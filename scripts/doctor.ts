// Local healthcheck and ACP capability probe for opencode-mistral-acp.
// Never reads, writes, or prints credentials or global OpenCode config.

import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { AcpClient } from "../src/acp/client.ts"
import { resolveRuntime } from "../src/runtime/locate.ts"

interface DoctorReport {
  readonly runtime: {
    readonly found: boolean
    readonly binary?: string
    readonly version?: string
    readonly error?: string
  }
  readonly acpCapabilities?: {
    readonly image: boolean
    readonly fork: boolean
    readonly systemPrompt: boolean
    readonly sessionOnlyConfig: boolean
  }
  readonly opencodeCli?: string
  readonly localConfigExists: boolean
}

const INIT_TIMEOUT_MS = 10_000

function opencodeVersion(): string | undefined {
  try {
    return execFileSync("opencode", ["--version"], { encoding: "utf8", timeout: 5_000 }).trim()
  } catch {
    return undefined
  }
}

async function initializeWithTimeout(client: AcpClient): Promise<DoctorReport["acpCapabilities"]> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const init = client.initialize()
  // Prevent unhandled late rejection if timeout wins and finally closes the client.
  init.catch(() => {})
  try {
    return await Promise.race([
      init,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`vibe-acp initialize timed out after ${INIT_TIMEOUT_MS}ms`)),
          INIT_TIMEOUT_MS,
        )
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function main(): Promise<void> {
  const resolved = await resolveRuntime()
  const localConfigExists = existsSync(resolve(process.cwd(), "opencode.json"))
  const cli = opencodeVersion()
  if (resolved.runtime === undefined) {
    const report: DoctorReport = {
      runtime: { found: false, error: resolved.error },
      localConfigExists,
      opencodeCli: cli,
    }
    console.log(JSON.stringify(report, null, 2))
    process.exitCode = 1
    return
  }

  let capabilities: DoctorReport["acpCapabilities"]
  const client = AcpClient.start({
    binary: resolved.runtime.binary,
    cwd: tmpdir(),
    env: process.env,
    onUpdate: () => {},
    onPermission: async () => "cancelled",
  })
  try {
    capabilities = await initializeWithTimeout(client)
  } finally {
    await client.close().catch(() => {})
  }

  const runtimeInfo: {
    found: boolean
    binary: string
    version?: string
  } = {
    found: true,
    binary: resolved.runtime.binary,
  }
  if (resolved.runtime.version !== undefined) runtimeInfo.version = resolved.runtime.version

  const report: DoctorReport = {
    runtime: runtimeInfo,
    acpCapabilities: capabilities,
    localConfigExists,
    opencodeCli: cli,
  }
  console.log(JSON.stringify(report, null, 2))
}

if (import.meta.main) void main()

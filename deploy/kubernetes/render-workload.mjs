import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const defaultTemplatePath = join(here, 'workload.yaml.in')

const HOST_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/
const NODE_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/
const SECRET_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/
const IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._/:@-]{2,255}$/
const REVISION_RE = /^[A-Za-z0-9._-]{4,128}$/
const PULL_POLICIES = new Set(['Always', 'IfNotPresent', 'Never'])

function requireEnv(env, name) {
  const value = env[name]?.trim()
  if (!value) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

function validateHost(name, value) {
  if (!HOST_RE.test(value)) {
    throw new Error(`Invalid hostname in ${name}: expected bare hostname without scheme or path`)
  }
  return value
}

export function renderWorkload(env, template = readFileSync(defaultTemplatePath, 'utf8')) {
  const node = requireEnv(env, 'PULSE_NODE')
  if (!NODE_RE.test(node)) throw new Error('Invalid PULSE_NODE value')

  const portRaw = requireEnv(env, 'PULSE_HOST_PORT')
  if (!/^\d+$/.test(portRaw)) throw new Error('Invalid PULSE_HOST_PORT: must be an integer')
  const port = Number(portRaw)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('Invalid PULSE_HOST_PORT: must be an unprivileged port between 1024 and 65535')
  }

  const image = requireEnv(env, 'PULSE_IMAGE')
  if (!IMAGE_RE.test(image) || /[\s"'$\\]/.test(image)) {
    throw new Error('Invalid PULSE_IMAGE reference')
  }

  const pullPolicy = env.PULSE_IMAGE_PULL_POLICY?.trim() || 'IfNotPresent'
  if (!PULL_POLICIES.has(pullPolicy)) {
    throw new Error(`Invalid PULSE_IMAGE_PULL_POLICY: ${pullPolicy}`)
  }

  const lanHost = validateHost('PULSE_LAN_HOST', requireEnv(env, 'PULSE_LAN_HOST'))
  const publicHostRaw = env.PULSE_PUBLIC_HOST?.trim() || ''
  const publicHost = publicHostRaw ? validateHost('PULSE_PUBLIC_HOST', publicHostRaw) : ''

  const origin =
    env.PULSE_ORIGIN?.trim() ||
    (publicHost ? `https://${publicHost},https://${lanHost}` : `https://${lanHost}`)
  if (/[\r\n"'$\\]/.test(origin)) throw new Error('Invalid PULSE_ORIGIN value')

  const pullSecret = env.PULSE_IMAGE_PULL_SECRET?.trim() || ''
  if (pullSecret && !SECRET_RE.test(pullSecret)) {
    throw new Error('Invalid PULSE_IMAGE_PULL_SECRET name')
  }

  const revision = env.PULSE_REVISION?.trim() || ''
  if (revision && !REVISION_RE.test(revision)) {
    throw new Error('Invalid PULSE_REVISION value')
  }

  const annotationsBlock = revision
    ? `      annotations:\n        pulse.ksora.dev/revision: "${revision}"`
    : ''
  const pullSecretsBlock = pullSecret ? `      imagePullSecrets:\n        - name: "${pullSecret}"` : ''

  const replacements = new Map([
    ['${PULSE_NODE}', node],
    ['${PULSE_HOST_PORT}', String(port)],
    ['${PULSE_IMAGE}', image],
    ['${PULSE_IMAGE_PULL_POLICY}', pullPolicy],
    ['${PULSE_ORIGIN}', origin],
  ])

  const lines = []
  for (const rawLine of template.split('\n')) {
    if (rawLine === '${PULSE_POD_ANNOTATIONS_BLOCK}') {
      if (annotationsBlock) lines.push(annotationsBlock)
      continue
    }
    if (rawLine === '${PULSE_IMAGE_PULL_SECRETS_BLOCK}') {
      if (pullSecretsBlock) lines.push(pullSecretsBlock)
      continue
    }
    let line = rawLine
    for (const [token, value] of replacements) {
      if (line.includes(token)) line = line.replaceAll(token, value)
    }
    lines.push(line)
  }

  const yaml = lines.join('\n')
  const unresolved = yaml.match(/\$\{[A-Z0-9_]+\}/g)
  if (unresolved) {
    throw new Error(`Unresolved template placeholders: ${[...new Set(unresolved)].join(', ')}`)
  }

  return {
    yaml,
    target: {
      lanHost,
      ...(publicHost ? { publicHost } : {}),
      expectedImage: image,
      ...(revision ? { revision } : {}),
    },
  }
}

function parseArgs(argv) {
  const opts = { check: false, output: '', targetOutput: '' }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--check') opts.check = true
    else if (arg === '--output') opts.output = argv[++i] ?? ''
    else if (arg === '--target-output') opts.targetOutput = argv[++i] ?? ''
    else throw new Error(`Unknown argument: ${arg}`)
  }
  return opts
}

function runCheck() {
  const withRegistry = renderWorkload({
    PULSE_NODE: 'worker-example',
    PULSE_HOST_PORT: '18080',
    PULSE_IMAGE: 'registry.example.org/pulse:0123456789abcdef',
    PULSE_IMAGE_PULL_SECRET: 'pulse-registry',
    PULSE_LAN_HOST: 'pulse.internal.example.org',
    PULSE_PUBLIC_HOST: 'pulse.example.org',
    PULSE_REVISION: '0123456789abcdef',
  })
  for (const expected of [
    'kubernetes.io/hostname: "worker-example"',
    'image: "registry.example.org/pulse:0123456789abcdef"',
    'imagePullPolicy: "IfNotPresent"',
    '- name: "pulse-registry"',
    'value: "https://pulse.example.org,https://pulse.internal.example.org"',
    'pulse.ksora.dev/revision: "0123456789abcdef"',
    'containerPort: 18080',
  ]) {
    if (!withRegistry.yaml.includes(expected)) {
      throw new Error(`Expected rendered YAML to include: ${expected}`)
    }
  }

  const localOnly = renderWorkload({
    PULSE_NODE: 'worker-example',
    PULSE_HOST_PORT: '18080',
    PULSE_IMAGE: 'docker.io/library/pulse:local',
    PULSE_IMAGE_PULL_POLICY: 'Never',
    PULSE_LAN_HOST: 'pulse.internal.example.org',
  })
  if (localOnly.yaml.includes('imagePullSecrets:')) {
    throw new Error('Expected imagePullSecrets to be omitted when PULSE_IMAGE_PULL_SECRET is empty')
  }
  if (localOnly.yaml.includes('pulse.ksora.dev/revision')) {
    throw new Error('Expected revision annotation to be omitted when PULSE_REVISION is empty')
  }
  if (!localOnly.yaml.includes('value: "https://pulse.internal.example.org"')) {
    throw new Error('Expected LAN-only PULSE_ORIGIN when PULSE_PUBLIC_HOST is omitted')
  }
  console.log('Kubernetes workload template check passed')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.check) {
    runCheck()
  } else {
    const { yaml, target } = renderWorkload(process.env)
    if (opts.output) writeFileSync(opts.output, yaml, 'utf8')
    else process.stdout.write(yaml)
    if (opts.targetOutput) {
      writeFileSync(opts.targetOutput, `${JSON.stringify(target, null, 2)}\n`, 'utf8')
    }
  }
}

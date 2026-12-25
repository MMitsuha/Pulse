import { spawnSync } from 'node:child_process'

function run(command, args, payload) {
  const result = spawnSync(command, args, { input: payload, encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`${command} failed with status ${result.status}: ${result.stderr?.trim() || ''}`)
  }
  return result.stdout
}

function runJson(command, args, payload) {
  return JSON.parse(run(command, args, payload))
}

function requireEnv(name) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

const gitlabHost = requireEnv('GITLAB_HOST')
const gitlabProject = requireEnv('GITLAB_PROJECT')
const namespace = process.env.KUBE_NAMESPACE?.trim() || 'pulse'
const serviceAccount = process.env.KUBE_SERVICE_ACCOUNT?.trim() || 'gitlab-deploy'
const duration = process.env.TOKEN_DURATION?.trim() || '2160h'
const environmentScope = process.env.GITLAB_ENVIRONMENT_SCOPE?.trim() || 'production'
const kubeContext = process.env.KUBE_CONTEXT?.trim()

const kubectlBase = [...(kubeContext ? ['--context', kubeContext] : []), '-n', namespace]
const kubectlJson = (...args) => runJson('kubectl', [...kubectlBase, ...args, '-o', 'json'])

const encodedProject = encodeURIComponent(gitlabProject)
const gitlabArgs = (path, ...args) => [
  'api',
  '--hostname',
  gitlabHost,
  `projects/${encodedProject}${path ? `/${path}` : ''}`,
  ...args,
]

const project = runJson('glab', gitlabArgs(''))
if (project.path_with_namespace !== gitlabProject) {
  throw new Error(`Unexpected GitLab project: ${project.path_with_namespace}`)
}

const clusterServer =
  process.env.KUBE_SERVER?.trim() ||
  run('kubectl', [
    ...(kubeContext ? ['--context', kubeContext] : []),
    'config',
    'view',
    '--minify',
    '-o',
    'jsonpath={.clusters[0].cluster.server}',
  ]).trim()
if (!clusterServer) throw new Error('Unable to determine Kubernetes API server URL')

const key = 'KUBE_CONFIG'
const variables = runJson('glab', gitlabArgs('variables', '--paginate'))
const existing = variables.find(
  (item) => item.key === key && item.environment_scope === environmentScope,
)
if (existing && !(existing.hidden && existing.protected && existing.masked)) {
  throw new Error('Existing KUBE_CONFIG variable does not meet protected+masked+hidden checks')
}

const ca = kubectlJson('get', 'configmap', 'kube-root-ca.crt').data['ca.crt']
const { token, expirationTimestamp } = kubectlJson(
  'create',
  'token',
  serviceAccount,
  `--duration=${duration}`,
).status

const kubeconfig = {
  apiVersion: 'v1',
  kind: 'Config',
  clusters: [
    {
      name: 'k8s',
      cluster: {
        server: clusterServer,
        'certificate-authority-data': Buffer.from(ca).toString('base64'),
      },
    },
  ],
  users: [{ name: serviceAccount, user: { token } }],
  contexts: [{ name: namespace, context: { cluster: 'k8s', user: serviceAccount, namespace } }],
  'current-context': namespace,
}

const varPath = existing
  ? `variables/${key}?filter[environment_scope]=${encodeURIComponent(environmentScope)}`
  : 'variables'

const result = runJson(
  'glab',
  gitlabArgs(varPath, '--method', existing ? 'PUT' : 'POST', '--input', '-'),
  JSON.stringify({
    key,
    value: JSON.stringify(kubeconfig),
    variable_type: 'file',
    environment_scope: environmentScope,
    protected: true,
    raw: true,
    masked: true,
    ...(!existing && { masked_and_hidden: true }),
    description: `${serviceAccount} expires ${expirationTimestamp}. Refresh with deploy/kubernetes/refresh-access.mjs.`,
  }),
)

if (!(result.hidden && result.protected && result.masked && result.variable_type === 'file')) {
  throw new Error('GitLab variable protection check failed after update')
}

console.log(
  `Updated ${key} (${environmentScope}) on ${gitlabHost}/${gitlabProject}; expires ${expirationTimestamp}`,
)

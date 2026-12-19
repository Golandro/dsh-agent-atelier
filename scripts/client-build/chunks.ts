/**
 * 客户端 chunk 的单一元数据与文件名规则（规格 #173 / 票 #174）。
 *
 * 三个懒加载 chunk 的源入口与 loader 函数名只在 `CLIENT_CHUNKS` 登记；
 * `client.js` / `client.<name>.js` 的命名、匹配与构建前清理都从同一份模板派生。
 */

/** 包名：注册头 id 与样式标记共用。 */
export const PACKAGE_NAME = 'dsh-agent-atelier'

/** 客户端唯一入口（仓库根相对 POSIX）与主产物文件名。 */
export const CLIENT_ENTRY = 'src/dsh/client/index.ts'
export const CLIENT_ENTRY_FILE = 'client.js'

/** 懒加载 chunk 元数据：源入口（仓库根相对 POSIX）与 chunk-loader 导出函数名。 */
export const CLIENT_CHUNKS = [
  { name: 'editor', entry: 'src/client/chunks/editor/index.ts', loader: 'loadEditorChunk' },
  { name: 'list', entry: 'src/client/chunks/list/index.tsx', loader: 'loadListChunk' },
  { name: 'registry', entry: 'src/client/chunks/registry/index.tsx', loader: 'loadRegistryChunk' },
] as const

/** 包内 chunk 名的合法字符（与宿主 `CLIENT_CHUNK` 文件规则一致）。 */
const CHUNK_NAME_SOURCE = '[A-Za-z0-9][A-Za-z0-9._-]*'
const CHUNK_NAME_TOKEN = '<name>'
const CHUNK_FILE_TEMPLATE = `client.${CHUNK_NAME_TOKEN}.js`

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const [chunkFilePrefix, chunkFileSuffix] = CHUNK_FILE_TEMPLATE.split(CHUNK_NAME_TOKEN)

/** `rolldownOptions.output.chunkFileNames` 的 Vite 占位符形式。 */
export const CLIENT_CHUNK_FILE_PATTERN = CHUNK_FILE_TEMPLATE.replace(CHUNK_NAME_TOKEN, '[name]')

/** 匹配 / 改写包内 chunk 文件名的正则源（动态 require 正则复用同一份）。 */
export const PACKAGE_CHUNK_FILE_REGEX_SOURCE =
  `${escapeRegExp(chunkFilePrefix!)}${CHUNK_NAME_SOURCE}${escapeRegExp(chunkFileSuffix!)}`

const PACKAGE_CHUNK_FILE_RE = new RegExp(`^${PACKAGE_CHUNK_FILE_REGEX_SOURCE}$`)

function isPackageChunkFile(fileName: string): boolean {
  return PACKAGE_CHUNK_FILE_RE.test(fileName)
}

const LEGACY_CLIENT_ASSETS = new Set(['dsh-agent-atelier.css', 'dsh-agent-atelier.css.map'])

/**
 * 构建前清理面：主入口 / 包内 chunk 的 JS 与 `.map`，以及历史 CSS asset。
 * 不匹配 tsc 主机产物或其他 `lib/` 文件。
 */
export function isClientBuildArtifact(fileName: string): boolean {
  if (LEGACY_CLIENT_ASSETS.has(fileName)) return true
  const sourceName = fileName.endsWith('.map') ? fileName.slice(0, -'.map'.length) : fileName
  return sourceName === CLIENT_ENTRY_FILE || isPackageChunkFile(sourceName)
}

function packageChunkDeps(imports: readonly string[]): string[] {
  const deps: string[] = []
  for (const imported of imports) {
    const fileName = imported.startsWith('./') ? imported.slice(2) : imported
    if (!isPackageChunkFile(fileName)) continue
    const dep = `./${fileName}`
    if (!deps.includes(dep)) deps.push(dep)
  }
  return deps
}

/** 注册头需要的 chunk 元数据切片（与 Vite ChunkInfo 结构兼容）。 */
interface ClientChunkInfo {
  readonly fileName: string
  readonly isEntry: boolean
  readonly imports: readonly string[]
}

/** 按 chunk 元数据生成 `__ModuleLoader__.load` 的注册头（主入口不带 `chunk`）。 */
export function registrationBanner(chunk: ClientChunkInfo): string {
  const isMainEntry = chunk.isEntry && chunk.fileName === CLIENT_ENTRY_FILE
  const fields = [
    `id: ${JSON.stringify(PACKAGE_NAME)}`,
    ...(isMainEntry ? [] : [`chunk: ${JSON.stringify(chunk.fileName)}`]),
    `deps: ${JSON.stringify(packageChunkDeps(chunk.imports))}`,
    'factory: (require) => {',
  ]
  return `window.__ModuleLoader__.load({ ${fields.join(', ')}`
}

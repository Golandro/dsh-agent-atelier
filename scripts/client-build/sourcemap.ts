/**
 * 客户端构建的 source map 路径策略单点（规格 #173 / 票 #174）。
 *
 * Vite 的 `sourcemapPathTransform` 输出统一为根相对虚拟路径，所有 sources 都
 * 以单个 `/` 开头，不含物理绝对路径、盘符、`file://` 或 `//`：
 *   - 仓库根内：`/<repo-relative>`（如 `/src/...`、根内 `/node_modules/...`）
 *   - 仓库根外：保留 `/node_modules/<suffix>`（pnpm realpath 等），其余归一到
 *     `/__external__/<sanitized>`
 *   - 虚拟非文件 source：`/__virtual__/<encoded>`
 * 前缀策略只在这里定义；调用方不在别处拼接或改写。
 */
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROOT, toPosix } from './paths.ts'

/** source map 虚拟路径的前缀策略（单点）。 */
const SOURCE_PATH_PREFIXES = {
  root: '/',
  nodeModules: 'node_modules/',
  external: '__external__/',
  virtual: '__virtual__/',
} as const

const FILE_URL_SCHEME = 'file://'
const WINDOWS_DRIVE_RE = /^[A-Za-z]:[\\/]/

function normalizePosixSegments(posixPath: string): string[] {
  const segments: string[] = []
  for (const segment of posixPath.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  return segments
}

function normalizeExternalPosix(posixPath: string): string {
  const segments = normalizePosixSegments(posixPath)
  const markerIndex = segments.lastIndexOf('node_modules')
  if (markerIndex !== -1) {
    const suffix = segments.slice(markerIndex + 1).join('/')
    if (suffix !== '') {
      return `${SOURCE_PATH_PREFIXES.root}${SOURCE_PATH_PREFIXES.nodeModules}${suffix}`
    }
  }
  if (segments.length > 0 && /^[A-Za-z]:$/.test(segments[0]!)) segments.shift()
  const tail = segments.join('/')
  return `${SOURCE_PATH_PREFIXES.root}${SOURCE_PATH_PREFIXES.external}${tail === '' ? 'unknown' : tail}`
}

function normalizePhysicalPath(physicalPath: string): string {
  const foreignWindowsPath = WINDOWS_DRIVE_RE.test(physicalPath) && !WINDOWS_DRIVE_RE.test(ROOT)
  if (!foreignWindowsPath) {
    const rootRelativeRaw = relative(ROOT, physicalPath)
    const rootRelative = toPosix(rootRelativeRaw)
    const withinRoot =
      rootRelative !== '' &&
      rootRelative !== '..' &&
      !rootRelative.startsWith('../') &&
      !isAbsolute(rootRelativeRaw) &&
      !WINDOWS_DRIVE_RE.test(rootRelativeRaw)
    if (withinRoot) return `${SOURCE_PATH_PREFIXES.root}${rootRelative}`
  }
  return normalizeExternalPosix(toPosix(physicalPath))
}

function normalizeVirtualSource(source: string): string {
  let encoded: string
  try {
    encoded = encodeURIComponent(source)
  } catch {
    encoded = 'unrepresentable'
  }
  return `${SOURCE_PATH_PREFIXES.root}${SOURCE_PATH_PREFIXES.virtual}${encoded === '' ? 'empty' : encoded}`
}

function resolveAbsoluteSource(source: string): string {
  if (WINDOWS_DRIVE_RE.test(source) && !WINDOWS_DRIVE_RE.test(ROOT)) return source
  return resolve(source)
}

/**
 * Vite `sourcemapPathTransform`：把 map source 归一为根相对虚拟路径。
 * 不设 `sourceRoot`，不输出物理绝对路径、`file://` 或 `//`。
 */
export function sourcemapSourcePath(source: string, sourcemapPath: string): string {
  if (source.startsWith(FILE_URL_SCHEME)) {
    try {
      return normalizePhysicalPath(resolve(fileURLToPath(source)))
    } catch {
      return normalizeVirtualSource(source)
    }
  }
  if (source.startsWith('.')) {
    let mapFile = sourcemapPath
    if (sourcemapPath.startsWith(FILE_URL_SCHEME)) {
      try {
        mapFile = fileURLToPath(sourcemapPath)
      } catch {
        mapFile = sourcemapPath
      }
    }
    return normalizePhysicalPath(resolve(ROOT, dirname(mapFile), source))
  }
  if (isAbsolute(source) || WINDOWS_DRIVE_RE.test(source)) {
    return normalizePhysicalPath(resolveAbsoluteSource(source))
  }
  return normalizeVirtualSource(source)
}

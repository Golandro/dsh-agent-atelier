/**
 * 项目 Skills 守卫：`.agents/skills/<name>/SKILL.md` 的机械维护契约。
 *
 * 只核对目录形状与 frontmatter（name 与目录名一致、kebab-case ≤64 字符；
 * description 必填且 ≤1024 字符），不判断 skill 的知识内容。
 * `.agents/skills/<name>/SKILL.md` 同时进入现行文档范围：链接、示例、URL 与索引
 * 由其它文档守卫负责。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { load as loadYaml } from 'js-yaml'
import { ROOT } from './paths.mjs'
import { defineDocGuard } from './doc-guard.mjs'

export const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const SKILL_DIR = '.agents/skills'
export const SKILL_NAME_MAX = 64
export const SKILL_DESCRIPTION_MAX = 1024

/** 解析 SKILL.md 首部 YAML frontmatter。 */
export function parseSkillFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (match === null) return { error: '缺少 YAML frontmatter（首行应为 ---）' }
  try {
    const data = loadYaml(match[1])
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return { error: 'frontmatter 不是对象' }
    return { data }
  } catch (error) {
    return { error: `frontmatter YAML 解析失败：${error.message}` }
  }
}

/** 实测：扫描 .agents/skills，核对目录形状与 frontmatter。 */
export function analyzeDocSkills(root = ROOT) {
  const problems = []
  const skillsRoot = join(root, SKILL_DIR)
  if (!existsSync(skillsRoot)) return { skills: 0, problems }
  let skills = 0
  const seenNames = new Map()
  const entries = readdirSync(skillsRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      problems.push(`Skills 目录只允许 <name>/SKILL.md 形状：${SKILL_DIR}/${entry.name}`)
      continue
    }
    const dirName = entry.name
    const file = `${SKILL_DIR}/${dirName}/SKILL.md`
    const abs = join(root, file)
    if (!existsSync(abs)) {
      problems.push(`缺少 SKILL.md：${file}`)
      continue
    }
    skills += 1
    const parsed = parseSkillFrontmatter(readFileSync(abs, 'utf8'))
    if (parsed.error) {
      problems.push(`${file}: ${parsed.error}`)
      continue
    }
    const { data } = parsed
    const name = data.name
    if (typeof name !== 'string' || name.trim() === '') {
      problems.push(`${file}: frontmatter name 必须是非空字符串`)
    } else {
      if (!SKILL_NAME_RE.test(name) || name.length > SKILL_NAME_MAX) {
        problems.push(`${file}: frontmatter name 非法（kebab-case，≤${SKILL_NAME_MAX} 字符）：${name}`)
      }
      if (name !== dirName) {
        problems.push(`${file}: frontmatter name「${name}」与目录名「${dirName}」不一致`)
      }
      if (seenNames.has(name)) {
        problems.push(`重复 skill name：${file} 与 ${seenNames.get(name)} 都声明「${name}」`)
      } else {
        seenNames.set(name, file)
      }
    }
    const description = data.description
    if (typeof description !== 'string' || description.trim() === '') {
      problems.push(`${file}: frontmatter description 必须是非空字符串`)
    } else if (description.length > SKILL_DESCRIPTION_MAX) {
      problems.push(`${file}: frontmatter description 超长（${description.length} > ${SKILL_DESCRIPTION_MAX}）`)
    }
  }
  return { skills, problems }
}

export const docSkillsGuard = defineDocGuard({
  kind: 'doc-skills',
  label: '项目 Skills',
  baselinePath: 'scripts/checklist/doc-skills-baseline.json',
  writeCommand: 'node scripts/check.mjs --write-doc-skills-baseline',
  analyze: analyzeDocSkills,
  measure: (scan) => ({ skills: scan.skills }),
  detail: ({ scan, problems }) => problems.length > 0
    ? `${problems.length} 处问题（${scan.skills} 个 skill）`
    : `${scan.skills} 个 skill 的目录与 frontmatter 合规（只核对结构，不评价知识内容）`,
  writeDetail: (scan) => `项目 Skills 基线已重写（${scan.skills} 个 skill${scan.problems.length > 0 ? ` · ${scan.problems.length} 处问题` : ''}）`,
})

export const runDocSkills = docSkillsGuard.run

import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const english = [
  'AGENTS.md', 'README.md', 'agent/GUIDELINES.md', 'agent/llms.txt', 'agent/llms-full.txt',
  'skills/qveris/SKILL.md', 'skills/qveris-cli/SKILL.md',
  'plugins/qveris-professional-data/skills/qveris-professional-data/SKILL.md',
  'docs/en-US/cli.md', 'docs/en-US/mcp-server.md', 'packages/cli/README.md', 'packages/mcp/README.md',
];
const chinese = ['README_zh-CN.md', 'docs/zh-CN/cli.md', 'docs/zh-CN/mcp-server.md', 'docs/cn/zh-CN/cli.md', 'docs/cn/zh-CN/mcp-server.md'];
const runtime = [
  'packages/mcp/src/index.ts', 'packages/js-sdk/src/integrations/ai.ts',
  'packages/python-sdk/qveris/client/tools.py', 'packages/python-sdk/qveris/integrations/_workflow.py',
  'packages/openclaw-qveris-plugin/src/qveris-tools.ts',
];
const skills = [
  'skills/qveris/SKILL.md',
  'skills/qveris-cli/SKILL.md',
  'plugins/qveris-professional-data/skills/qveris-professional-data/SKILL.md',
];

function checkSkillDescription(source, path) {
  const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  assert.ok(frontmatter, `${path}: missing YAML frontmatter`);
  const descriptions = [...frontmatter[1].matchAll(/^description:[ \t]*(.*)\r?$/gm)];
  assert.equal(descriptions.length, 1, `${path}: expected one top-level description`);
  const description = descriptions[0][1].trim().replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, '$1$2');
  for (const phrase of [/historical/i, /structured/i, /time series/i, /batch/i, /cross-entity/i]) {
    assert.match(description, phrase, `${path}: description must identify relevant data tasks`);
  }
  assert.doesNotMatch(description, /\b(?:only|when)\b[^.\n]*(?:fallback|insufficient|unavailable|missing|cannot|lack)/i,
    `${path}: description must not limit discovery to fallback`);
}

for (const path of skills) {
  test(`${path} frontmatter identifies data tasks independently of its body`, () => {
    const source = read(path);
    checkSkillDescription(source, path);
    assert.throws(() => checkSkillDescription(source.replace(/^description:.*\r?\n/m, ''), path));
    const fallbackOnly = source.replace(/^description:.*$/m,
      'description: Only use when other tools are unavailable for historical structured data, time series, batch and cross-entity comparisons.');
    assert.throws(() => checkSkillDescription(fallbackOnly, path));
  });
}

test('public guidance positively identifies data needs without making discovery mandatory', () => {
  for (const path of english) {
    const text = read(path);
    assert.match(text, /historical/i, path);
    assert.match(text, /time series/i, path);
    assert.match(text, /cross-entity/i, path);
    assert.doesNotMatch(text, /existing tools are insufficient|built-in tools are insufficient|local tools are insufficient/i, path);
  }
  for (const path of chinese) {
    const text = read(path);
    assert.match(text, /历史外部数据/, path);
    assert.match(text, /时间序列/, path);
    assert.match(text, /跨对象比较/, path);
    assert.doesNotMatch(text, /内置工具不足|能力缺失、Provider 未知/, path);
  }
});

test('runtime descriptions remain task-oriented and preserve execution boundaries', () => {
  for (const path of runtime) {
    const text = read(path).replace(/["'`+]/g, '').replace(/\s+/g, ' ');
    assert.match(text, /current or historical external data/i, path);
    assert.match(text, /time series, batch queries, cross-entity comparisons/i, path);
  }
  for (const path of ['AGENTS.md', 'README.md', 'skills/qveris/SKILL.md', 'skills/qveris-cli/SKILL.md']) {
    const text = read(path);
    assert.match(text, /first.hand source/i, path);
    assert.match(text, /local (?:computation|code)/i, path);
    assert.match(text, /authoriz/i, path);
    assert.match(text, /credits/i, path);
  }
});

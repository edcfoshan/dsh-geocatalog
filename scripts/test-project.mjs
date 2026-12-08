/** 项目对象与版本化自测 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import {
  createProject,
  serializeProject,
  deserializeProject,
  validateProject,
  projectStats,
  projectFileName,
  layerFromSource,
  PROJECT_EXT,
} from '../src/client/core/project.js';
import { createGroup, createLayer } from '../src/client/core/layerTree.js';
import {
  detectGit,
  ensureRepo,
  isRepo,
  commit,
  log,
  isDirty,
  restore,
  readState,
  writeState,
  setVersioned,
  isVersioned,
  canVersion,
  sourceRelPath,
  commitSources,
  DEFAULT_MAX_COMMIT_BYTES,
} from '../src/versioning.mjs';

let pass = 0;
let fail = 0;
const ok = (c, label, extra) => {
  if (c) {
    pass++;
    console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`);
  } else {
    fail++;
    console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`);
  }
};
const eq = (a, b, label) => ok(JSON.stringify(a) === JSON.stringify(b), label, JSON.stringify(a));

/* ============================== 项目对象 ============================== */

console.log('■ 项目构造');
{
  const p = createProject({ name: '测试项目' });
  eq(p.format, 'geocatalog-project', 'format 正确');
  eq(p.version, 1, 'version 1');
  eq(p.crs, 'EPSG:4326', '默认 CRS');
  eq(p.layers, [], '空图层树');
  eq(validateProject(p), [], '空项目合法');
}

console.log('\n■ 项目序列化往返');
{
  const p = createProject({
    name: '武汉',
    layers: [
      createGroup({
        name: '底图',
        children: [
          createLayer({ name: '水系', sourceId: 'data/rivers.geojson', filter: '"len">10' }),
          createLayer({ name: '道路', sourceId: 'data/roads.shp', checked: false }),
        ],
      }),
    ],
  });
  const raw = serializeProject(p);
  const text = JSON.stringify(raw);
  const { project, warnings } = deserializeProject(JSON.parse(text));
  eq(warnings, [], '往返无警告');
  eq(project.name, '武汉', '项目名保留');
  eq(project.layers[0].children.length, 2, '图层数保留');
  eq(project.layers[0].children[0].filter, '"len">10', '过滤器保留');
  eq(project.layers[0].children[1].checked, false, '不可见状态保留');
  eq(validateProject(project), [], '往返后仍合法');
}

console.log('\n■ 项目容错');
{
  let threw = '';
  try {
    deserializeProject({ format: 'something-else' });
  } catch (e) {
    threw = e.message;
  }
  ok(threw.includes('不是 GeoCatalog'), '拒绝错误格式', threw.slice(0, 30));

  threw = '';
  try {
    deserializeProject({ format: 'geocatalog-project', version: 99 });
  } catch (e) {
    threw = e.message;
  }
  ok(threw.includes('高于'), '拒绝更高版本', threw.slice(0, 30));

  const { warnings } = deserializeProject({
    format: 'geocatalog-project',
    version: 1,
    name: 'x',
    layers: [{ kind: 'layer', id: 'a', name: '没有源' }, { kind: 'layer', id: 'b', name: '有源', sourceId: 'data/a.geojson' }],
  });
  ok(warnings.some((w) => w.includes('没有源')), '跳过缺 sourceId 的图层');
}

console.log('\n■ 项目统计');
{
  const p = createProject({
    layers: [
      createGroup({ children: [createLayer({ sourceId: 'a' }), createGroup({ children: [createLayer({ sourceId: 'b', filter: 'x>1' })] })] }),
      createLayer({ sourceId: 'c' }),
    ],
  });
  eq(projectStats(p), { layerCount: 3, groupCount: 2, filteredCount: 1 }, '统计正确');
}

console.log('\n■ 文件名');
{
  eq(projectFileName('武汉 项目'), `武汉_项目${PROJECT_EXT}`, '空格转下划线');
  ok(projectFileName('a/b:c').indexOf('/') === -1, '非法字符被替换');
  eq(layerFromSource({ id: 'data/a.geojson', name: 'A' }).sourceId, 'data/a.geojson', 'layerFromSource');
}

/* ============================== 版本化 ============================== */

const gitInfo = await detectGit();
console.log(`\n■ git 探测：${gitInfo.available ? '可用 ' + gitInfo.version : '不可用'}`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'geocat-ver-'));
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'a.geojson'), '{"type":"FeatureCollection","features":[]}', 'utf8');

if (!gitInfo.available) {
  console.log('  - 跳过版本化测试（无 git）');
} else {
  console.log('\n■ 仓库初始化');
  {
    ok(!(await isRepo(dataDir)), '初始不是仓库');
    const res = await ensureRepo(dataDir);
    ok(res.created === true, '初始化成功');
    ok(await isRepo(dataDir), '现在是仓库');
    const again = await ensureRepo(dataDir);
    ok(again.created === false, '重复初始化幂等');
  }

  console.log('\n■ 提交与历史');
  {
    fs.writeFileSync(path.join(dataDir, 'a.geojson'), '{"type":"FeatureCollection","features":[{"type":"Feature"}]}', 'utf8');
    const c1 = await commit(dataDir, ['a.geojson'], 'data: 修改 a');
    ok(c1.ok && c1.committed, '第一次提交成功', c1.hash || '');

    const noChange = await commit(dataDir, ['a.geojson'], 'data: 无变更');
    ok(noChange.ok && !noChange.committed, '无变更时不产生空提交');

    const l = await log(dataDir, 'a.geojson');
    ok(l.ok && l.entries.length >= 1, '能读历史', `${l.entries.length} 条`);
    ok(l.entries[0].subject === 'data: 修改 a', '最新提交信息正确', l.entries[0].subject);

    ok(await isDirty(dataDir, 'a.geojson') === false, '提交后无未提交改动');
    fs.writeFileSync(path.join(dataDir, 'a.geojson'), '{"changed":true}', 'utf8');
    ok(await isDirty(dataDir, 'a.geojson') === true, '修改后标记为脏');
  }

  console.log('\n■ 回滚');
  {
    const before = fs.readFileSync(path.join(dataDir, 'a.geojson'), 'utf8');
    const l = await log(dataDir, 'a.geojson');
    const target = l.entries[0].full;
    const res = await restore(dataDir, 'a.geojson', target);
    ok(res.ok, '回滚成功');
    const after = fs.readFileSync(path.join(dataDir, 'a.geojson'), 'utf8');
    ok(after !== before, '内容确实变了');
    ok(after.includes('features'), '恢复到了提交时的版本');
  }

  console.log('\n■ 版本化开关');
  {
    ok(!isVersioned(dataDir, 'data/a.geojson'), '默认未版本化');
    setVersioned(dataDir, 'data/a.geojson', true);
    ok(isVersioned(dataDir, 'data/a.geojson'), '开启后为 true');
    setVersioned(dataDir, 'data/a.geojson', false);
    ok(!isVersioned(dataDir, 'data/a.geojson'), '可关闭');
  }

  console.log('\n■ 提交粒度：一次操作一个提交');
  {
    fs.writeFileSync(path.join(dataDir, 'a.geojson'), '{"batch":1}', 'utf8');
    fs.writeFileSync(path.join(dataDir, 'b.geojson'), '{"batch":1}', 'utf8');
    setVersioned(dataDir, 'data/a.geojson', true);
    setVersioned(dataDir, 'data/b.geojson', true);
    const res = await commitSources(dataDir, ['data/a.geojson', 'data/b.geojson'], 'data: 一次操作改两个源');
    ok(res.ok && res.committed, '一次提交涵盖两个源');
    const l = await log(dataDir, 'a.geojson');
    ok(l.entries[0].subject === 'data: 一次操作改两个源', '提交信息一致', l.entries[0].subject);
    const lb = await log(dataDir, 'b.geojson');
    ok(lb.entries[0].full === l.entries[0].full, '两个文件落在同一个提交里', lb.entries[0].short);
  }

  console.log('\n■ 未开启版本化的源被跳过');
  {
    setVersioned(dataDir, 'data/b.geojson', false);
    const res = await commitSources(dataDir, ['data/a.geojson', 'data/b.geojson'], 'x');
    ok(res.skipped.some((s) => s.id === 'data/b.geojson' && s.reason === '未开启版本化'), '跳过的源有原因');
  }

  console.log('\n■ 路径与大文件判定');
  {
    eq(sourceRelPath(dataDir, 'data/a.geojson'), 'a.geojson', '去掉 data/ 前缀');
    eq(sourceRelPath(dataDir, 'data/x.gpkg::layer1'), 'x.gpkg', '去掉 ::layer 后缀');
    eq(sourceRelPath(dataDir, 'abs:C:/x/y.shp'), null, '绝对路径不参与');
    eq(sourceRelPath(dataDir, 'pg:local::public.t'), null, 'PostGIS 不参与');

    const big = path.join(dataDir, 'big.geojson');
    fs.writeFileSync(big, Buffer.alloc(2048));
    const small = canVersion(dataDir, 'data/a.geojson', 1024 * 1024);
    ok(small.ok, '小文件可版本化');
    const blocked = canVersion(dataDir, 'data/big.geojson', 1024);
    ok(!blocked.ok && blocked.reason.includes('超过阈值'), '大文件被拒绝', blocked.reason);
    const pgBlocked = canVersion(dataDir, 'pg:local::public.t');
    ok(!pgBlocked.ok, 'PostGIS 被拒绝');
  }

  console.log('\n■ 状态文件');
  {
    const st = readState(dataDir);
    ok(typeof st.settings.maxCommitBytes === 'number', '有默认阈值');
    ok(st.sources['data/a.geojson'].versioned === true, '状态已持久化');
  }
}

fs.rmSync(tmp, { recursive: true, force: true });

console.log(`\n${fail === 0 ? 'ok' : 'FAILED'}  通过 ${pass} / ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
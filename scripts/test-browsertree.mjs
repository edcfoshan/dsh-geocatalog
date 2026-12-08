/** Browser 树模型自测：三态懒加载、差分刷新、三种过滤模式、路径保留 */
import {
  ItemState,
  ItemType,
  Capability,
  createItem,
  createDirectory,
  createLayerItem,
  createCollection,
  createErrorItem,
  canFetchMore,
  hasChildren,
  populate,
  refreshChildren,
  depopulate,
  sortItems,
  findItem,
  walkItems,
  expandedPaths,
  applyExpandedPaths,
  compileFilter,
  filterPaths,
  FilterMode,
  __resetBrowserSeq,
} from '../src/client/core/browserTree.js';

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

__resetBrowserSeq();

console.log('■ 节点构造与初始状态');
{
  const dir = createDirectory('C:/data', 'data');
  eq(dir.state, ItemState.NotPopulated, '新建节点为 NotPopulated');
  ok(hasChildren(dir) === true, '未填充时乐观返回 true（显示展开箭头）');
  ok(canFetchMore(dir) === true, '可懒加载');

  const layer = createLayerItem({ path: 'C:/data/a.geojson', name: 'a.geojson' });
  ok(canFetchMore(layer) === false, '图层是叶子，不可 fetchMore');
  ok(hasChildren(layer) === false, '叶子无子项');
}

console.log('\n■ 三态状态机');
{
  const dir = createDirectory('C:/x', 'x');
  let resolveLoader;
  const loader = () => new Promise((r) => (resolveLoader = r));

  const p = populate(dir, loader);
  eq(dir.state, ItemState.Populating, '加载中为 Populating');
  ok(hasChildren(dir) === true, 'Populating 时仍显示展开箭头');

  resolveLoader([createLayerItem({ path: 'C:/x/a.geojson', name: 'a.geojson' })]);
  await p;
  eq(dir.state, ItemState.Populated, '完成后为 Populated');
  eq(dir.children.length, 1, '子项已填充');
  eq(canFetchMore(dir), false, '已填充不可再 fetchMore');
}

console.log('\n■ 空目录：填充后无子项');
{
  const dir = createDirectory('C:/empty', 'empty');
  await populate(dir, async () => []);
  eq(dir.state, ItemState.Populated, '已填充');
  ok(hasChildren(dir) === false, '空目录不再显示展开箭头');
}

console.log('\n■ 加载失败');
{
  const dir = createDirectory('C:/bad', 'bad');
  await populate(dir, async () => {
    throw new Error('权限不足');
  });
  eq(dir.state, ItemState.Populated, '失败也进入 Populated（避免无限重试）');
  eq(dir.children.length, 1, '生成一个错误子节点');
  eq(dir.children[0].type, ItemType.Error, '类型为 error');
  ok(dir.children[0].name.includes('权限不足'), '错误信息可读');
  ok(dir.error.includes('权限不足'), '节点自身记录错误');
}

console.log('\n■ 差分刷新');
{
  const dir = createDirectory('C:/r', 'r');
  await populate(dir, async () => [
    createLayerItem({ path: 'C:/r/a.geojson', name: 'a.geojson' }),
    createLayerItem({ path: 'C:/r/b.geojson', name: 'b.geojson' }),
  ]);
  const originalB = dir.children.find((c) => c.path === 'C:/r/b.geojson');

  // a 消失、b 保留、c 新增
  refreshChildren(dir, [
    createLayerItem({ path: 'C:/r/b.geojson', name: 'b.geojson' }),
    createLayerItem({ path: 'C:/r/c.geojson', name: 'c.geojson' }),
  ]);
  eq(dir.children.map((c) => c.name).sort(), ['b.geojson', 'c.geojson'], 'a 被移除、c 被加入');
  const keptB = dir.children.find((c) => c.path === 'C:/r/b.geojson');
  ok(keptB === originalB, '保留的节点对象身份不变（不重建）');
}

console.log('\n■ 递归刷新已填充子树');
{
  const parent = createCollection('C:/p', 'p', { capabilities: Capability.Fertile | Capability.RefreshChildrenWhenItemIsRefreshed });
  const child = createDirectory('C:/p/sub', 'sub');
  parent.children = [child];
  parent.state = ItemState.Populated;
  await populate(child, async () => [createLayerItem({ path: 'C:/p/sub/a.geojson', name: 'a.geojson' })]);

  refreshChildren(parent, [createDirectory('C:/p/sub', 'sub')]);
  const refreshedChild = parent.children[0];
  ok(refreshedChild === child, '子节点对象保留');
  eq(refreshedChild.children.length, 1, '子节点内部被子项保留（本轮不重扫，只保结构）');
}

console.log('\n■ depopulate 退回未填充');
{
  const dir = createDirectory('C:/d', 'd');
  await populate(dir, async () => [createLayerItem({ path: 'C:/d/a.geojson', name: 'a.geojson' })]);
  depopulate(dir);
  eq(dir.state, ItemState.NotPopulated, '退回 NotPopulated');
  eq(dir.children.length, 0, '子项清空');
  ok(hasChildren(dir) === true, '又重新显示展开箭头');
}

console.log('\n■ 排序：目录优先');
{
  const sorted = sortItems([
    createLayerItem({ path: 'z.geojson', name: 'z.geojson' }),
    createDirectory('C:/a', 'a 目录'),
    createLayerItem({ path: 'a.geojson', name: 'a.geojson' }),
  ]);
  eq(sorted[0].type, ItemType.Directory, '目录排第一');
  eq(sorted.slice(1).map((i) => i.name), ['a.geojson', 'z.geojson'], '文件按名称');
}

console.log('\n■ 查找与遍历');
{
  const root = [
    createDirectory('C:/a', 'a'),
    createDirectory('C:/b', 'b'),
  ];
  root[0].children = [createLayerItem({ path: 'C:/a/x.geojson', name: 'x.geojson' })];
  ok(findItem(root, 'C:/a/x.geojson') !== null, '按 path 找到深层节点');
  ok(findItem(root, 'C:/none') === null, '找不到返回 null');
  const names = [];
  walkItems(root, (item, depth) => names.push(`${item.name}@${depth}`));
  eq(names, ['a@0', 'x.geojson@1', 'b@0'], '深度优先遍历');
}

console.log('\n■ 展开路径持久化');
{
  const root = [createDirectory('C:/a', 'a'), createDirectory('C:/b', 'b')];
  root[0].children = [createDirectory('C:/a/sub', 'sub')];
  root[0].state = ItemState.Populated;
  root[0].children[0].state = ItemState.Populated;
  root[0].children[0].children = [createLayerItem({ path: 'C:/a/sub/x.geojson', name: 'x.geojson' })];
  root[0].expanded = true;
  root[0].children[0].expanded = true;
  const paths = expandedPaths(root);
  eq(paths, ['C:/a', 'C:/a/sub'], '记录所有展开路径');

  root[0].expanded = false;
  root[0].children[0].expanded = false;
  applyExpandedPaths(root, paths);
  ok(root[0].expanded && root[0].children[0].expanded, '可恢复');
}

console.log('\n■ 过滤：三种模式语义不同');
{
  // Normal：包含语义（自动包 *…*）
  const normal = compileFilter('road', FilterMode.Normal, false);
  ok(normal.test('main_road.shp'), 'Normal 匹配包含');
  ok(normal.test('ROAD'), 'Normal 默认大小写不敏感');
  ok(!normal.test('rail.shp'), 'Normal 不匹配无关');

  // Wildcards：位置由用户控制
  const wild = compileFilter('road*', FilterMode.Wildcards, false);
  ok(wild.test('road_main.shp'), 'Wildcards 前缀匹配');
  ok(!wild.test('main_road.shp'), 'Wildcards 不自动包含');

  const wildQ = compileFilter('ro?d', FilterMode.Wildcards, false);
  ok(wildQ.test('road'), 'Wildcards ? 匹配单字符');
  ok(wildQ.test('roXd'), 'Wildcards ? 也匹配别的单字符');
  ok(!wildQ.test('roaad'), 'Wildcards ? 不匹配两个字符');

  // Regex：整串一条
  const regex = compileFilter('^road_\\d+$', FilterMode.Regex, false);
  ok(regex.test('road_12'), 'Regex 整串匹配');
  ok(!regex.test('x_road_12'), 'Regex 不自动包含');

  // | 分隔只在 Normal / Wildcards 生效
  const multi = compileFilter('a|b', FilterMode.Normal, false);
  ok(multi.test('xa'), 'Normal 支持 | 或');
  ok(multi.test('b'), 'Normal | 第二项');
  const regexPipe = compileFilter('^a$|^b$', FilterMode.Regex, false);
  ok(regexPipe.test('a') && regexPipe.test('b'), 'Regex 自己写 |');

  // 大小写敏感
  const cs = compileFilter('Road', FilterMode.Normal, true);
  ok(!cs.test('road'), '大小写敏感时不匹配');

  // 空与非法
  ok(compileFilter('') === null, '空串不过滤');
  ok(compileFilter('(', FilterMode.Regex) === null, '非法正则当不过滤');
}

console.log('\n■ 过滤保留路径');
{
  const root = [
    createDirectory('C:/data', 'data'),
    createDirectory('C:/other', 'other'),
  ];
  root[0].state = ItemState.Populated;
  root[1].state = ItemState.Populated;
  root[0].children = [
    createLayerItem({ path: 'C:/data/rivers.geojson', name: 'rivers.geojson' }),
    createLayerItem({ path: 'C:/data/roads.geojson', name: 'roads.geojson' }),
  ];
  root[1].children = [createLayerItem({ path: 'C:/other/x.geojson', name: 'x.geojson' })];

  const regex = compileFilter('road', FilterMode.Normal, false);
  const keep = filterPaths(root, regex);
  ok(keep.has('C:/data'), '命中项的祖先被保留');
  ok(keep.has('C:/data/roads.geojson'), '命中项本身保留');
  ok(!keep.has('C:/data/rivers.geojson'), '未命中项被剔除');
  ok(!keep.has('C:/other'), '无关分支整条剔除');
  ok(filterPaths(root, null) === null, '无过滤时返回 null（表示全显示）');
}

console.log(`\n${fail === 0 ? 'ok' : 'FAILED'}  通过 ${pass} / ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
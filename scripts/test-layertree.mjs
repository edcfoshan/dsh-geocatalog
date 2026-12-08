/**
 * test-layertree.mjs — 图层树模型自测
 * 重点验证 QGIS 语义：三态可见性、Z 序、互斥组、移动环检测、分组
 */

import {
  createGroup,
  createLayer,
  nodeChecked,
  isNodeVisible,
  checkboxState,
  walk,
  findNode,
  allLayers,
  visibleLayers,
  applyCheck,
  setRecursive,
  checkWithAncestors,
  uncheckWithAncestors,
  toggleChecked,
  toggleCheckedExclusive,
  enforceExclusiveOnOpen,
  renameNode,
  setExpanded,
  setFilter,
  setCategoryChecked,
  insertNode,
  removeNode,
  moveNode,
  moveByOffset,
  moveToEdge,
  dropRowToIndex,
  groupSelected,
  serializeTree,
  deserializeTree,
  __resetIdSeq,
} from '../src/client/core/layerTree.js';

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

__resetIdSeq();

console.log('■ 节点构造');
{
  const g = createGroup({ name: '底图' });
  const l = createLayer({ name: '水系', sourceId: 'data/rivers.geojson' });
  ok(g.kind === 'group' && g.checked === true && g.expanded === true, '组默认可见且展开');
  ok(l.kind === 'layer' && l.filter === '', '图层默认无过滤器');
  ok(g.id !== l.id, 'id 唯一');
}

console.log('\n■ 双可见性概念（QEP 86）');
{
  const tree = [
    createGroup({
      id: 'G',
      children: [
        createLayer({ id: 'A', checked: true }),
        createLayer({ id: 'B', checked: false }),
      ],
    }),
  ];
  // 组复选框是二元的：只看自身勾选位，不由子节点推导
  eq(checkboxState(tree[0]), true, '组复选框为二元 true（不是 partial）');
  eq(nodeChecked(tree[0].children[0]), true, 'A 自身勾选');
  eq(nodeChecked(tree[0].children[1]), false, 'B 自身未勾选');

  const hidden = applyCheck(tree, 'G', false, false);
  eq(hidden[0].checked, false, '取消勾选组：组自身变 false');
  eq(hidden[0].children.map((c) => c.checked), [true, false], '子节点勾选位**不变**（关键：不连带）');
  eq(visibleLayers(hidden).length, 0, '但实际可见图层为 0（祖先不可见）');

  const shown = applyCheck(hidden, 'G', true, false);
  eq(shown[0].children.map((c) => c.checked), [true, false], '重新勾选组：子状态原样恢复');
  eq(visibleLayers(shown).map((l) => l.id), ['A'], '只有 A 可见');
}

console.log('\n■ 点击图层的四条规则');
{
  const base = () => [
    createGroup({
      id: 'G',
      children: [createLayer({ id: 'A', checked: false }), createLayer({ id: 'B', checked: true })],
      checked: false,
    }),
  ];

  // 规则 1：勾选叶子 → 连带祖先
  const onLeaf = applyCheck(base(), 'A', true, false);
  eq(onLeaf[0].checked, true, '勾选 A 自动勾选祖先组 G');
  eq(onLeaf[0].children.map((c) => c.checked), [true, true], 'A 打开、B 保持原样');
  eq(visibleLayers(onLeaf).map((l) => l.id), ['A', 'B'], '两个都可见');

  // 规则 3：取消叶子 → 不动祖先
  const offLeaf = applyCheck(base(), 'B', false, false);
  eq(offLeaf[0].checked, false, '取消 B 不动祖先组');
  eq(offLeaf[0].children.map((c) => c.checked), [false, false], '只有 B 变了');

  // 规则 2：Ctrl → 递归写全部子孙
  const ctrlOn = applyCheck(base(), 'G', true, true);
  eq(ctrlOn[0].children.map((c) => c.checked), [true, true], 'Ctrl+点组：子孙全开');
  const ctrlOff = applyCheck(ctrlOn, 'G', false, true);
  eq(ctrlOff[0].children.map((c) => c.checked), [false, false], 'Ctrl+点组再关：子孙全关');
}

console.log('\n■ 连带祖先 / 祖先一起取消');
{
  const tree = [
    createGroup({
      id: 'G1',
      checked: false,
      children: [
        createGroup({ id: 'G2', checked: false, children: [createLayer({ id: 'L', checked: false })] }),
      ],
    }),
  ];
  const up = checkWithAncestors(tree, 'L');
  eq(up[0].checked, true, 'Check and All its Parents：G1 打开');
  eq(findNode(up, 'G2').node.checked, true, 'G2 打开');
  eq(findNode(up, 'L').node.checked, true, 'L 打开');

  const down = uncheckWithAncestors(up, 'L');
  eq(down[0].checked, false, 'Ctrl+点图层：G1 一起取消');
  eq(findNode(down, 'G2').node.checked, false, 'G2 一起取消');
  eq(findNode(down, 'L').node.checked, false, 'L 取消');
}

console.log('\n■ 空组可见性');
{
  const emptyGroup = createGroup({ checked: true });
  eq(checkboxState(emptyGroup), true, '空组复选框仍反映自身勾选位');
  eq(visibleLayers([emptyGroup]).length, 0, '但没有图层可画');
}

console.log('\n■ Z 序：数组顺序 = 自上而下');
{
  const tree = [
    createLayer({ id: 'TOP', name: '上' }),
    createLayer({ id: 'MID', name: '中' }),
    createLayer({ id: 'BOT', name: '下' }),
  ];
  const order = visibleLayers(tree).map((l) => l.id);
  eq(order, ['TOP', 'MID', 'BOT'], 'visibleLayers 保持数组顺序（索引 0 = 最上层）');
}

console.log('\n■ 嵌套可见性');
{
  const tree = [
    createGroup({
      id: 'OUT',
      children: [
        createGroup({
          id: 'IN',
          children: [createLayer({ id: 'DEEP' })],
        }),
      ],
    }),
  ];
  eq(visibleLayers(tree).length, 1, '默认可见');
  const off = applyCheck(tree, 'OUT', false, false);
  eq(visibleLayers(off).length, 0, '外层组关闭后深层图层不可见');
  eq(findNode(off, 'DEEP').node.checked, true, '深层勾选位未被改写');
}

console.log('\n■ 互斥组');
{
  const tree = [
    createGroup({
      id: 'X',
      mutuallyExclusive: true,
      children: [createLayer({ id: 'L1', checked: true }), createLayer({ id: 'L2', checked: false })],
    }),
  ];
  const opened = enforceExclusiveOnOpen(toggleCheckedExclusive(tree, 'L2'), 'L2');
  const states = opened[0].children.map((c) => [c.id, c.checked]);
  eq(states, [
    ['L1', false],
    ['L2', true],
  ], '打开 L2 自动关闭 L1');

  // 关掉唯一可见的那个 → 全组无选中（不是回退到上一个）
  const allOff = toggleCheckedExclusive(opened, 'L2');
  eq(allOff[0].children.map((c) => c.checked), [false, false], '互斥组允许全关，不回退');

  // Ctrl 递归开启时，互斥组只开一个
  const recursive = setRecursive(tree, 'X', true);
  eq(recursive[0].children.filter((c) => c.checked).length, 1, 'Ctrl 递归开启互斥组：只勾一个');
}

console.log('\n■ 重命名');
{
  const tree = [createLayer({ id: 'A', name: '旧名' })];
  eq(renameNode(tree, 'A', '  新名  ')[0].name, '新名', '去掉首尾空格');
  eq(renameNode(tree, 'A', '   ')[0].name, '旧名', '空白名不生效');
}

console.log('\n■ 插入 / 删除 / 移动');
{
  let tree = [createLayer({ id: 'A' }), createLayer({ id: 'B' })];
  tree = insertNode(tree, null, 1, createLayer({ id: 'C' }));
  eq(tree.map((n) => n.id), ['A', 'C', 'B'], '根层指定位置插入');

  const group = createGroup({ id: 'G' });
  tree = insertNode(tree, null, 0, group);
  tree = insertNode(tree, 'G', undefined, createLayer({ id: 'D' }));
  eq(findNode(tree, 'G').node.children.map((n) => n.id), ['D'], '插进组');

  const [without, removed] = removeNode(tree, 'C');
  ok(removed && removed.id === 'C', '删除返回被移除节点');
  eq(without.map((n) => n.id), ['G', 'A', 'B'], '删除后顺序正确');

  const moved = moveNode(without, 'B', 'G', 0);
  eq(findNode(moved, 'G').node.children.map((n) => n.id), ['B', 'D'], '移进组并置于首位');
  eq(moved.map((n) => n.id), ['G', 'A'], '根层少了一个');
}

console.log('\n■ 移动环检测');
{
  const tree = [
    createGroup({
      id: 'OUT',
      children: [createGroup({ id: 'IN', children: [createLayer({ id: 'X' })] })],
    }),
  ];
  const attempt = moveNode(tree, 'OUT', 'IN', 0);
  eq(attempt.map((n) => n.id), ['OUT'], '把组拖进自己的后代被拒绝');
  eq(findNode(attempt, 'OUT').node.children[0].id, 'IN', '结构未被破坏');

  const selfInto = moveNode(tree, 'OUT', 'OUT', 0);
  eq(findNode(selfInto, 'OUT').parent, null, '拖到自己身上无效');
}

console.log('\n■ 上移 / 下移 / 置顶置底');
{
  let tree = [createLayer({ id: 'A' }), createLayer({ id: 'B' }), createLayer({ id: 'C' })];
  tree = moveByOffset(tree, 'B', -1);
  eq(tree.map((n) => n.id), ['B', 'A', 'C'], '上移一位');
  tree = moveByOffset(tree, 'B', 1);
  eq(tree.map((n) => n.id), ['A', 'B', 'C'], '下移一位');

  tree = moveToEdge(tree, 'C', 'top');
  eq(tree.map((n) => n.id), ['C', 'A', 'B'], '置顶');
  tree = moveToEdge(tree, 'C', 'bottom');
  eq(tree.map((n) => n.id), ['A', 'B', 'C'], '置底');

  const noop = moveByOffset(tree, 'A', -1);
  eq(noop.map((n) => n.id), ['A', 'B', 'C'], '已在顶部再上移不变');
}

console.log('\n■ 分组选中');
{
  let tree = [createLayer({ id: 'A' }), createLayer({ id: 'B' }), createLayer({ id: 'C' })];
  tree = groupSelected(tree, ['A', 'C'], '新组');
  ok(tree.length === 2, '两个图层被收进一个组');
  const g = tree.find((n) => n.kind === 'group');
  ok(!!g && g.name === '新组', '组名正确');
  eq(g.children.map((c) => c.id), ['A', 'C'], '组内保持原相对顺序');
  eq(tree.filter((n) => n.kind === 'layer').map((n) => n.id), ['B'], '未选中的留在根层');
}

console.log('\n■ 渲染器分类子节点');
{
  let tree = [
    createLayer({
      id: 'L',
      renderer: {
        type: 'categorized',
        field: 'type',
        categories: [
          { value: 'a', label: 'A', color: '#f00', checked: true },
          { value: 'b', label: 'B', color: '#0f0', checked: true },
        ],
      },
    }),
  ];
  tree = setCategoryChecked(tree, 'L', 1, false);
  eq(tree[0].renderer.categories.map((c) => c.checked), [true, false], '单独关闭一个分类');
}

console.log('\n■ 过滤器与展开态');
{
  let tree = [createLayer({ id: 'L' })];
  tree = setFilter(tree, 'L', '"pop" > 100');
  eq(tree[0].filter, '"pop" > 100', '设置子集表达式');
  tree = setExpanded(tree, 'L', false);
  eq(tree[0].expanded, false, '折叠');
}

console.log('\n■ 序列化往返');
{
  const tree = [
    createGroup({
      id: 'G1',
      name: '底图',
      mutuallyExclusive: true,
      children: [
        createLayer({
          id: 'L1',
          name: '水系',
          sourceId: 'data/rivers.geojson',
          filter: '"len" > 100',
          style: { color: '#00f', width: 2 },
          renderer: { type: 'categorized', field: 'type', categories: [{ value: 'x', label: 'X', color: '#f00', checked: true }] },
        }),
        createLayer({ id: 'L2', name: '道路', sourceId: 'data/roads.shp', checked: false }),
      ],
    }),
  ];
  const json = serializeTree(tree);
  const text = JSON.stringify(json);
  ok(!text.includes('runtime'), '序列化剔除运行时状态');
  const back = deserializeTree(JSON.parse(text));
  eq(serializeTree(back), json, '序列化往返一致');
  eq(back[0].mutuallyExclusive, true, '互斥组标记保留');
  eq(back[0].children[0].filter, '"len" > 100', '过滤器保留');
  eq(back[0].children[1].checked, false, '不可见状态保留');
  eq(back[0].children[0].renderer.categories.length, 1, '渲染器分类保留');
}

console.log('\n■ 不可变性');
{
  const tree = [createGroup({ id: 'G', children: [createLayer({ id: 'A' })] })];
  const snapshot = JSON.stringify(serializeTree(tree));
  applyCheck(tree, 'A', false, false);
  renameNode(tree, 'A', '改了');
  moveByOffset(tree, 'A', 1);
  eq(serializeTree(tree), JSON.parse(snapshot), '所有变更函数都不修改原树');
}

console.log('\n■ 遍历');
{
  const tree = [
    createGroup({
      id: 'G',
      children: [createGroup({ id: 'G2', children: [createLayer({ id: 'A' })] }), createLayer({ id: 'B' })],
    }),
  ];
  const visited = [];
  walk(tree, (node, parent, depth) => visited.push(`${node.id}@${depth}`));
  eq(visited, ['G@0', 'G2@1', 'A@2', 'B@1'], '深度优先且带层级');
  eq(allLayers(tree).map((l) => l.id), ['A', 'B'], 'allLayers 只返图层');
}

console.log('\n■ 拖拽落点换算');
{
  // dropRow 是"插入到移动前数组的第 N 行之前"
  eq(dropRowToIndex(0, 2), 0, '拖到第 0 行之前 → 最终下标 0');
  eq(dropRowToIndex(3, 1), 2, '拖到第 3 行之前（源在其上）→ 减 1');
  eq(dropRowToIndex(1, 1), 1, '拖到自己所在行 → 不变');

  let tree = [createLayer({ id: 'A' }), createLayer({ id: 'B' }), createLayer({ id: 'C' })];
  // 把 A 拖到 C 之后（落点行 = 3，源 index 0）
  tree = moveNode(tree, 'A', null, dropRowToIndex(3, 0));
  eq(tree.map((n) => n.id), ['B', 'C', 'A'], 'A 拖到末尾');
  // 把 A 拖回最前
  tree = moveNode(tree, 'A', null, dropRowToIndex(0, 2));
  eq(tree.map((n) => n.id), ['A', 'B', 'C'], 'A 拖回最前');
}

console.log('\n■ Ctrl 递归与互斥组交互');
{
  const tree = [
    createGroup({
      id: 'X',
      mutuallyExclusive: true,
      checked: false,
      children: [createLayer({ id: 'L1', checked: false }), createLayer({ id: 'L2', checked: false })],
    }),
  ];
  const on = applyCheck(tree, 'X', true, true);
  eq(on[0].children.filter((c) => c.checked).length, 1, '递归开启互斥组时仍只开一个');
  eq(on[0].children[0].checked, true, '默认开第一个');

  const off = applyCheck(on, 'X', false, true);
  eq(off[0].children.every((c) => !c.checked), true, '递归关闭全部');
}

console.log(`\n${fail === 0 ? 'ok' : 'FAILED'}  通过 ${pass} / ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
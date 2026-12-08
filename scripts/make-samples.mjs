/**
 * make-samples.mjs — 生成示例地理数据（含刻意注入的治理问题）
 * 运行： node scripts/make-samples.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '..', 'data');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(path.join(DATA, '_governed'), { recursive: true });
fs.mkdirSync(path.join(DATA, '_reports'), { recursive: true });

const write = (name, obj) => {
  fs.writeFileSync(path.join(DATA, name), typeof obj === 'string' ? obj : JSON.stringify(obj, null, 1), 'utf8');
  console.log('  ✓', name);
};

/* ============================ 1. 城市点（脏数据集中） ============================ */

const CITIES = [
  ['上海', '上海', 121.4737, 31.2304, 2489.4, 44652.8, '310000'],
  ['北京', '北京', 116.4074, 39.9042, 2189.3, 40269.6, '110000'],
  ['广州', '广东', 113.2644, 23.1291, 1881.1, 28839.0, '440100'],
  ['深圳', '广东', 114.0579, 22.5431, 1756.0, 30664.9, '440300'],
  ['重庆', '重庆', 106.5516, 29.5630, 3205.4, 27894.0, '500000'],
  ['成都', '四川', 104.0665, 30.5723, 2119.2, 19917.0, '510100'],
  ['武汉', '湖北', 114.3055, 30.5928, 1364.9, 17716.8, '420100'],
  ['杭州', '浙江', 120.1551, 30.2741, 1220.4, 18109.4, '330100'],
  ['南京', '江苏', 118.7969, 32.0603, 942.3, 16355.3, '320100'],
  ['苏州', '江苏', 120.6195, 31.2994, 1284.8, 22718.3, '320500'],
  ['西安', '陕西', 108.9398, 34.3416, 1316.3, 10688.3, '610100'],
  ['长沙', '湖南', 112.9388, 28.2282, 1004.8, 13270.7, '430100'],
  ['郑州', '河南', 113.6254, 34.7466, 1274.2, 12691.0, '410100'],
  ['青岛', '山东', 120.3844, 36.0662, 1025.7, 14136.5, '370200'],
  ['沈阳', '辽宁', 123.4294, 41.7964, 911.8, 7249.7, '210100'],
  ['大连', '辽宁', 121.6147, 38.9140, 745.0, 7825.9, '210200'],
  ['昆明', '云南', 102.8329, 24.8801, 860.0, 7222.5, '530100'],
  ['合肥', '安徽', 117.2827, 31.8206, 946.5, 12013.1, '340100'],
  ['福州', '福建', 119.2965, 26.0745, 842.0, 11324.5, '350100'],
  ['厦门', '福建', 118.0894, 24.4798, 528.0, 7033.9, '350200'],
  ['济南', '山东', 117.1205, 36.6510, 913.0, 11432.2, '370100'],
  ['南昌', '江西', 115.8582, 28.6829, 643.0, 6650.5, '360100'],
  ['贵阳', '贵州', 106.6302, 26.6477, 610.0, 4711.0, '520100'],
  ['南宁', '广西', 108.3665, 22.8170, 883.0, 5120.5, '450100'],
  ['哈尔滨', '黑龙江', 126.5349, 45.8038, 988.5, 5352.0, '230100'],
  ['长春', '吉林', 125.3245, 43.8868, 908.7, 6638.0, '220100'],
  ['石家庄', '河北', 114.5025, 38.0455, 1122.4, 6490.3, '130100'],
  ['太原', '山西', 112.5489, 37.8706, 530.4, 5121.6, '140100'],
  ['兰州', '甘肃', 103.8343, 36.0611, 435.9, 3231.2, '620100'],
  ['西宁', '青海', 101.7782, 36.6171, 246.8, 1548.8, '630100'],
  ['银川', '宁夏', 106.2782, 38.4664, 285.9, 2262.8, '640100'],
  ['乌鲁木齐', '新疆', 87.6177, 43.7928, 408.0, 3897.1, '650100'],
  ['拉萨', '西藏', 91.1409, 29.6456, 86.8, 742.0, '540100'],
  ['呼和浩特', '内蒙古', 111.6708, 40.8183, 349.6, 3339.7, '150100'],
  ['海口', '海南', 110.1983, 20.0442, 287.3, 2053.0, '460100'],
  ['宁波', '浙江', 121.5497, 29.8683, 954.4, 14594.9, '330200'],
  ['无锡', '江苏', 120.3017, 31.5747, 746.2, 14850.8, '320200'],
  ['温州', '浙江', 120.6994, 27.9944, 957.3, 8029.8, '330300'],
  ['东莞', '广东', 113.7518, 23.0207, 1046.7, 10855.4, '441900'],
  ['佛山', '广东', 113.1220, 23.0288, 949.9, 12156.5, '440600'],
  ['泉州', '福建', 118.6757, 24.8739, 878.2, 12102.9, '350500'],
  ['烟台', '山东', 121.4479, 37.4638, 710.2, 8711.7, '370600'],
];

const DATES = ['2024-01-15', '2024/06/30', '2024年3月1日', '2024-11-20', '2024.05.09'];
const STATUS = ['直辖市', '省会', '计划单列市', '地级市'];

const cityFeatures = CITIES.map(([name, prov, lon, lat, pop, gdp, code], i) => {
  const props = {
    id: `C${String(i + 1).padStart(3, '0')}`,
    name,
    province: prov,
    admin_code: code,
    pop_wan: pop,
    gdp_yi: gdp,
    status: STATUS[i % STATUS.length],
    update_date: DATES[i % DATES.length],
    remark: i % 7 === 0 ? '-' : '',
  };
  return {
    type: 'Feature',
    properties: props,
    geometry: { type: 'Point', coordinates: [lon, lat] },
  };
});

// —— 注入问题 ——
// 1) 完全重复要素（3 条）
cityFeatures.push(structuredClone(cityFeatures[0]));
cityFeatures.push(structuredClone(cityFeatures[3]));
cityFeatures.push(structuredClone(cityFeatures[6]));
// 2) 空几何（2 条）
cityFeatures.push({ type: 'Feature', properties: { id: 'C901', name: '数据缺坐标', province: '未知', pop_wan: null, gdp_yi: null, status: '地级市', update_date: '2024-01-01', remark: '待补' }, geometry: null });
cityFeatures.push({ type: 'Feature', properties: { id: 'C902', name: '解析失败', province: '未知', pop_wan: null, gdp_yi: null, status: '地级市', update_date: '2024-01-01', remark: '待补' } });
// 3) 坐标越界
cityFeatures.push({ type: 'Feature', properties: { id: 'C903', name: '坐标越界样例', province: '测试', admin_code: '000000', pop_wan: 10, gdp_yi: 100, status: '地级市', update_date: '2024-02-02', remark: '' }, geometry: { type: 'Point', coordinates: [200.45, 31.2] } });
// 4) 经纬度颠倒
cityFeatures.push({ type: 'Feature', properties: { id: 'C904', name: '轴线颠倒样例', province: '测试', admin_code: '000001', pop_wan: 10, gdp_yi: 100, status: '地级市', update_date: '2024-02-02', remark: '' }, geometry: { type: 'Point', coordinates: [31.2304, 121.4737] } });
// 5) 主键重复
cityFeatures[10].properties.id = 'C003';
// 6) 名称带空格 / 全角空格
cityFeatures[6].properties.name = '  武汉  ';
cityFeatures[7].properties.name = '杭州\u3000';
// 7) 数值字段混文本
cityFeatures[2].properties.pop_wan = '1881.1万';
cityFeatures[4].properties.gdp_yi = '27894亿元';
// 8) 占位符
cityFeatures[5].properties.remark = '未知';
cityFeatures[8].properties.pop_wan = -9999;
// 9) 坐标精度过高
cityFeatures[1].geometry.coordinates = [116.40740001234567, 39.90420009876543];
// 10) 枚举写法不一致
cityFeatures[9].properties.status = '直辖市 ';
cityFeatures[11].properties.status = '省会城市';
// 11) 字段命名：额外加一个带空格的列（少量要素有值）
cityFeatures[0].properties['City Name'] = 'Shanghai';
cityFeatures[3].properties['City Name'] = 'Shenzhen';

write('yangtze_cities.geojson', {
  type: 'FeatureCollection',
  name: 'yangtze_cities',
  features: cityFeatures,
});
write(
  'yangtze_cities.geojson.meta.json',
  `{
  "title": "长江经济带及全国主要城市点位（示例）",
  "source": "示例数据 · DEMO",
  "owner": "数据治理组",
  "updatedAt": "2024-11-20",
  "classification": "内部",
  "license": "示例用途",
  "crs": "EPSG:4326",
  "idField": "id",
  "tags": ["城市", "人口", "GDP"],
  "notes": "坐标与人口为演示用近似值，勿用于分析。"
}`,
);

/* ============================ 2. 河流线（部分脏） ============================ */

const rivers = [
  {
    name: '长江',
    coords: [
      [91.0, 33.4], [95.5, 32.9], [99.2, 28.2], [100.2, 26.5], [102.7, 26.9],
      [104.1, 28.8], [105.4, 28.9], [106.5, 29.6], [108.4, 30.4], [110.4, 30.8],
      [112.0, 30.4], [114.3, 30.6], [115.9, 29.9], [117.2, 30.9], [118.8, 32.1], [121.5, 31.4],
    ],
  },
  {
    name: '黄河',
    coords: [
      [96.0, 34.9], [98.5, 35.2], [100.5, 35.0], [102.4, 35.7], [103.8, 36.1],
      [105.5, 37.5], [106.3, 38.5], [107.5, 39.5], [110.4, 40.3], [110.5, 37.5],
      [110.4, 34.6], [112.5, 34.8], [113.7, 34.8], [116.5, 36.0], [118.6, 37.8],
    ],
  },
  {
    name: '珠江',
    coords: [[104.0, 25.0], [106.2, 24.1], [108.3, 23.1], [109.8, 23.4], [110.3, 23.5], [112.5, 23.1], [113.6, 22.8], [113.7, 22.2]],
  },
  {
    name: '淮河',
    coords: [[113.3, 33.5], [114.1, 33.0], [115.5, 32.6], [116.4, 32.5], [117.4, 32.6], [118.5, 33.0], [119.5, 33.6]],
  },
  {
    name: '松花江',
    coords: [[126.0, 45.0], [126.6, 45.4], [127.3, 45.7], [128.4, 46.0], [129.5, 46.3], [131.0, 47.2], [132.5, 47.7]],
  },
];

const riverFeatures = rivers.map((r, i) => ({
  type: 'Feature',
  properties: {
    id: `R${i + 1}`,
    name: r.name,
    length_km: [6387, 5464, 2320, 1000, 1927][i],
    basin_area_wan_km2: [180, 75.2, 45.4, 27, 55.7][i],
    survey_year: [2019, 2020, 2021, 2018, 2020][i],
    gis_source: '示例折线',
  },
  geometry: { type: 'LineString', coordinates: r.coords },
}));

// 相邻重复点（松花江）
riverFeatures[4].geometry.coordinates.splice(3, 0, [128.4, 46.0], [128.4, 46.0]);
// 零长度线
riverFeatures.push({
  type: 'Feature',
  properties: { id: 'R6', name: '零长度测试', length_km: 0, basin_area_wan_km2: 0, survey_year: 2022, gis_source: '异常' },
  geometry: { type: 'LineString', coordinates: [[120, 30], [120, 30], [120, 30]] },
});
write('major_rivers.geojson', { type: 'FeatureCollection', name: 'major_rivers', features: riverFeatures });

/* ============================ 3. 区网格面（部分无效） ============================ */

const polyFeatures = [];
const lon0 = 114.0;
const lat0 = 22.45;
for (let r = 0; r < 4; r++) {
  for (let c = 0; c < 5; c++) {
    const x0 = lon0 + c * 0.12;
    const y0 = lat0 + r * 0.075;
    const ring = [
      [x0, y0],
      [x0 + 0.12, y0],
      [x0 + 0.12, y0 + 0.075],
      [x0, y0 + 0.075],
      [x0, y0],
    ];
    polyFeatures.push({
      type: 'Feature',
      properties: {
        grid_id: `G${String(r * 5 + c + 1).padStart(3, '0')}`,
        name: `治理单元 ${r + 1}-${c + 1}`,
        area_km2: 18.7,
        land_use: ['居住', '工业', '绿地', '商业'][(r + c) % 4],
        pop: 12000 + ((r * 5 + c) * 731) % 90000,
        checked: true,
      },
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
  }
}
// 未闭合环
polyFeatures[2].geometry.coordinates[0].pop();
// 自相交（蝴蝶结）
polyFeatures[7].geometry.coordinates = [[
  [114.0, 22.45],
  [114.12, 22.525],
  [114.12, 22.45],
  [114.0, 22.525],
  [114.0, 22.45],
]];
// 零面积（共线）
polyFeatures[12].geometry.coordinates = [[
  [114.0, 22.45],
  [114.05, 22.45],
  [114.1, 22.45],
  [114.0, 22.45],
]];
// 完全重复面
polyFeatures.push(structuredClone(polyFeatures[0]));
write('governance_grid.geojson', { type: 'FeatureCollection', name: 'governance_grid', features: polyFeatures });

/* ============================ 4. POI CSV ============================ */

const cats = ['商业', '零售', '餐饮', '公共服务'];
const rows = ['poi_id,name,lon,lat,category,area_m2,owner,updated'];
for (let i = 0; i < 120; i++) {
  const a = (i * 37) % 360;
  const rr = 0.02 + ((i * 13) % 100) / 3000;
  const lon = 120.1551 + rr * Math.cos((a * Math.PI) / 180);
  const lat = 30.2741 + rr * Math.sin((a * Math.PI) / 180);
  let name = `POI-${String(i + 1).padStart(3, '0')}`;
  let cat = cats[i % 4];
  let area = 100 + ((i * 91) % 4000);
  let owner = ['市政', '甲置业', '乙运营', '丙物业'][i % 4];
  let updated = ['2024-03-01', '2024/07/12', '2024年9月5日'][i % 3];
  if (i % 17 === 0) name = `  ${name} `;
  if (i % 23 === 0) cat = 'N/A';
  if (i % 19 === 0) cat = '商业 ';
  if (i % 29 === 0) area = '';
  if (i % 31 === 0) area = '38.5亩';
  if (i % 11 === 0) owner = '未知';
  rows.push(`${i + 1},${name},${lon.toFixed(7)},${lat.toFixed(7)},${cat},${area},${owner},${updated}`);
}
// 一条重复 + 一条坐标缺失
rows.push(rows[1]);
rows.push(`999,缺坐标POI,,,商业,120,甲置业,2024-03-01`);
write('poi_hangzhou.csv', rows.join('\n'));

/* ============================ 5. 干净对照数据 ============================ */

const aq = [];
for (let i = 0; i < 36; i++) {
  const lon = 116.2 + ((i % 6) * 0.12);
  const lat = 39.75 + (Math.floor(i / 6) * 0.07);
  aq.push({
    type: 'Feature',
    properties: {
      station_id: `AQ${String(i + 1).padStart(3, '0')}`,
      station_name: `监测站-${String(i + 1).padStart(2, '0')}`,
      city: '北京',
      pm25_ug_m3: Number((18 + ((i * 7) % 60) + Math.sin(i) * 4).toFixed(1)),
      aqi: 30 + ((i * 11) % 120),
      level: ['优', '良', '轻度污染'][i % 3],
      measured_at: `2024-11-${String(1 + (i % 28)).padStart(2, '0')}T08:00:00Z`,
      data_source: '示例空气质量平台',
    },
    geometry: { type: 'Point', coordinates: [Number(lon.toFixed(6)), Number(lat.toFixed(6))] },
  });
}
write('air_quality_beijing.geojson', {
  type: 'FeatureCollection',
  name: 'air_quality_beijing',
  crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
  features: aq,
});
write(
  'air_quality_beijing.geojson.meta.json',
  `{
  "title": "北京市空气质量监测站（示例）",
  "source": "示例数据 · DEMO",
  "owner": "环境数据组",
  "updatedAt": "2024-11-30",
  "classification": "公开",
  "license": "CC-BY-4.0(示例)",
  "crs": "EPSG:4326",
  "idField": "station_id",
  "tags": ["空气", "监测站"]
}`,
);

console.log('\n示例数据生成完成 →', DATA);
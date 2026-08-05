# osm2svg

将 OpenStreetMap 数据（`.osm` XML 或 `.osm.pbf` 二进制）转换为带样式的 SVG 地图。

## 功能特性

- **两种输入格式** — 流式解析 OSM XML（基于 `sax`）与 OSM PBF（基于 `osm-pbf-parser`），两者输出完全一致。
- **内存友好** — 两种解析器均为流式处理，可应对大型数据导出。
- **Web 墨卡托投影**（EPSG:3857），可自动适配数据范围或通过 `--bbox` 指定。
- **几何构建** — 闭合区域路径构面、开放路径构线，支持 `multipolygon`/`boundary` 关系及内孔洞。
- **样式规则** — 基于标签为地物/水域/建筑填充、道路/铁路/水道描边设置样式，并按 z 序分层渲染。
- **交通专题** — 铁路/地铁/有轨电车细分样式、站点与停靠站标记、`route` 线路关系按线路着色、换乘站识别、`--transit` 干净底图模式与符号图例。
- **地名标签** — 根据行政区划等级自动调整字号。

## 安装与构建

```sh
npm install
npm run build        # 输出 dist/cli.js
```

## 快速上手

从零开始完成一次转换，共四步：

```sh
# 1. 安装依赖（首次使用）
npm install

# 2. 构建命令行工具，生成 dist/cli.js
npm run build

# 3. 用示例数据渲染一张地图（无需联网）
node dist/cli.js data/demo.osm -o map.svg --decorate

# 4. 用浏览器打开 map.svg 查看结果
#  Windows:  start map.svg
#  macOS:    open map.svg
#  Linux:    xdg-open map.svg
```

> 建议先运行第 3 步确认环境正常，再用你自己的数据。

## 使用流程详解

### 1. 准备 OSM 数据

支持两种格式，`osm2svg` 会根据文件扩展名自动识别：

| 格式 | 扩展名 | 来源示例 |
| --- | --- | --- |
| OSM XML | `.osm` | [Overpass API](https://overpass-api.de/) 导出、OSM 官方 JOSM 导出 |
| OSM PBF | `.osm.pbf` | [Geofabrik](https://download.geofabrik.de/) 地区数据包、Planet 数据 |

- 无需预处理，直接传入原始导出文件即可。
- 两种格式产出完全相同的 SVG（见下方「验证」）。

### 2. 基本转换

最简单的用法（输出到标准输出）：

```sh
node dist/cli.js data/demo.osm
```

将结果保存为文件：

```sh
node dist/cli.js data/demo.osm -o map.svg
```

### 3. 控制画布尺寸与视野

默认画布为 `1000 × 1000` 像素。指定尺寸：

```sh
node dist/cli.js map.osm -o map.svg --width 800 --height 600
```

默认自动计算所有要素的外包范围并等比缩放填充画布。如需框选特定区域，使用 `--bbox`（经纬度顺序为 `minLon,minLat,maxLon,maxLat`）：

```sh
# 东经 6.62° 到 6.635°，北纬 46.51° 到 46.525°
node dist/cli.js map.osm -o map.svg --bbox 6.62,46.51,6.635,46.525
```

> 提示：可从 [openstreetmap.org](https://www.openstreetmap.org/export) 页面获取区域边界的经纬度范围。

### 4. 外观调整

```sh
# 修改背景色
node dist/cli.js map.osm -o map.svg --background "#f2efe9"

# 添加比例尺与指北针
node dist/cli.js map.osm -o map.svg --decorate

# 关闭地名标签
node dist/cli.js map.osm -o map.svg --no-labels
```

参数可以组合使用：

```sh
node dist/cli.js data/demo.osm -o map.svg --decorate --width 1200 --height 900 --bbox 6.626,46.518,6.634,46.526
```

### 5. 交通（铁路 / 地铁）地图

工具内置铁路、地铁、有轨电车等公共交通渲染能力。

**铁路样式细分**：按 `railway=` 值区分渲染 —— `rail`（干线，双色路轨）、`subway`（地铁，粗双色）、`light_rail`/`tram`（有轨电车）、`service`（侧线）、`disused`/`abandoned`（废弃虚线）。

**站点与停靠站**：识别 `railway=station`、`railway=halt`、`railway=tram_stop`、`railway=subway_entrance`、`railway=stop_position` 及 `public_transport=platform`；站点绘制圆形标记 + 站名标签，换乘站（同时被多条线路经过）显示为加粗圆环。

**线路关系着色**：解析 `type=route` 且 `route=train/subway/light_rail/tram` 的关系，将成员路径拼成线路并着色 —— 优先使用 `colour` / `route_color` / `color` 标签（支持 `#hex` 与常用英文色名），缺失时按 `ref`/`name` 稳定取色盘。线路代号（`ref`）以彩色标签标注在线路中段。

**只渲染交通图层**（`--transit`）：隐藏土地、水域、建筑、道路，只保留铁路底图 + 线路 + 站点 + 站名，适合做干净的线路底图。transit 模式下轨道采用**彩色双线轨**渲染——线路色作外缘、白色间隔、深色芯线，白底上清晰可读；被线路覆盖的轨道不再重复画灰色底轨，未被线路覆盖的轨道用高对比 casing：

```sh
node dist/cli.js data/demo.osm -o transit.svg --transit
```

**轨道图层标注**：根据 `tunnel=yes` / `location=underground` / `layer<0` 判断**地下段**（颜色变浅、变细），根据 `bridge=yes` / `location=overground` / `layer>0` 判断**高架段**（加粗），两种模式均生效：

```sh
node dist/cli.js data/demo.osm -o transit.svg --transit
node dist/cli.js map.osm -o map.svg        # 正常模式同样标注
```

**站点过滤**：transit 模式默认只标记/标注**主要站点**（`railway=station` / `halt` / `tram_stop`），忽略大量重复的 `railway=stop_position`、`subway_entrance` 等细碎节点，避免成片无关点和标签。如需全部显示：

```sh
node dist/cli.js data/demo.osm -o transit.svg --transit --all-stops
```

**正线简化（大尺度地图）**：跨城市/区域级的大范围地图上，双轨、道岔、股道、侧线会叠成一团。`--mainline-only` 以乘客运行线 `route=train|railway` 关系为唯一正线：把关系成员**合并成一条平滑正线**（双轨自动坍缩），丢弃未纳入路线的平行/孪生轨道；同时把车辆段/动车所配线扇区（含未打 `service` 标签的裸 `railway=rail` 扇区）合并成最外侧轮廓（凸包足迹），连接正线的**走行线**不并入凸包、以细虚线**单独铺设**；地铁/有轨电车等城轨在 mainline-only 下不绘制，站点只保留主线 route 关系的节点成员（`--all-stops` 除外）：

```sh
node dist/cli.js region.osm -o region.svg --mainline-only
node dist/cli.js region.osm -o transit.svg --transit --mainline-only
```

多条主线共享同一走廊时（如京沪线/京广线/京哈线在城郊平行并行），会默认把 60m 内的**平行轨道坍缩成一条走廊线**避免重叠；`--no-collapse` 可保留双线。高架/地下段的加粗/变浅样式默认开启，`--no-layers` 可关闭。

**线路平滑曲线**：transit 模式默认把正线与线路渲染成 **Catmull-Rom 样条**（三次贝塞尔曲线）而非生硬折线，站点咽喉处的折线连接更自然；`--no-smooth` 可改回折线，`--smooth` 让普通模式也启用平滑：

```sh
node dist/cli.js map.osm -o map.svg --transit --no-smooth
node dist/cli.js map.osm -o map.svg --smooth
```

**线路分段对齐**：transit 模式双线轨按「图层 run」渲染——拓扑相连且地下/高架/地面类别相同的连续线段合并为一条路径，中间连接点完全对齐，不再在每一段节点处鼓包错位；宽度变化只发生在图层切换点（高架加粗 / 地下变浅）。

**标签自动避让去重**：地名与站名统一按优先级（车站 > 停靠站 > 有轨电车站 > 停靠位置 > 出入口 > 地名）贪心放置，文本包围盒重叠即跳过。真实数据中一个车站常见的多个同名节点（`railway=stop_position` 等）只会保留一个标签，避免成片重复。

**交通图例**（`--legend`，`--transit` 模式自动开启）：左下角图例说明干线铁路 / 地铁 / 有轨电车 / 换乘站 / 站点 / 停靠站的符号：

```sh
node dist/cli.js data/demo.osm -o transit.svg --transit --legend
```

> 线路关系需要输入数据包含对应的 `route` 关系；直接从 Overpass / Geofabrik 导出的城市数据通常自带。

### 6. 验证输出

用浏览器打开 SVG 文件。若命令行没有报错但内容为空，通常是数据范围内没有可识别的要素（如只有 `node` 而无 `way`），可尝试改用 `--bbox` 扩大视野。

对比两种输入格式是否一致：

```sh
node dist/cli.js data/demo.osm      -o a.svg
node dist/cli.js data/demo.osm.pbf  -o b.svg
fc /b a.svg b.svg    # Windows
# diff a.svg b.svg   # macOS / Linux
```

### 命令行选项一览

| 选项 | 说明 |
| --- | --- |
| `-o, --output <file>` | 输出 SVG 文件路径（默认：标准输出） |
| `-W, --width <px>` | 画布宽度（默认 `1000`） |
| `-H, --height <px>` | 画布高度（默认 `1000`） |
| `-b, --bbox <minLon,minLat,maxLon,maxLat>` | 以指定边界框框选地图视野 |
| `-B, --background <color>` | 背景颜色 |
| `--decorate` | 添加比例尺 / 指北针 |
| `--no-labels` | 关闭地名标签 |
| `--transit` | 只渲染交通图层（铁路、线路、站点） |
| `--legend` | 添加交通符号图例（`--transit` 下自动开启） |
| `--all-stops` | transit 模式下也标记/标注停靠位置与出入口 |
| `--mainline-only` | 丢弃道岔/股道/侧线，只保留正线（大尺度地图） |
| `--smooth` | 轨道渲染为平滑曲线（transit 模式默认开启） |
| `--no-smooth` | 轨道渲染为直线折线 |
| `--no-layers` | 关闭高架加粗/地下变浅的图层样式 |
| `--no-collapse` | 关闭 mainline-only 平行轨道坍缩（保留双线/多线） |

### 常见问题

- **报错 `Empty geometry: nothing to render`**：数据中没有可渲染的要素。检查输入文件是否含 `way` 或带标签的对象；或指定 `--bbox`。
- **报错 `Invalid --bbox`**：检查经纬度顺序是否为 `minLon,minLat,maxLon,maxLat`，且最小值必须小于最大值。
- **中文 / 特殊字符无法显示**：标签文本已做 XML 转义，确保输入文件编码为 UTF-8。

## 项目结构

```
src/
  cli.ts                 命令行入口
  io/osmXmlParser.ts     流式 .osm XML 解析器
  io/pbfParser.ts        流式 .osm.pbf 解析器
  io/index.ts            格式识别 + 统一解析入口
  model/types.ts         OSMNode / OSMWay / OSMRelation / Tags
  model/osmStore.ts      内存存储与节点查找
  geo/mercator.ts        Web 墨卡托投影
  geo/geometry.ts        路径 → 多边形/线，关系 → 环
  geo/transit.ts         站点/线路/换乘识别、线路配色
  geo/viewport.ts        边界 → 视口适配 / SVG 坐标变换
  style/style.ts         标签 → 样式规则（填充、描边、标签）
  svg/renderer.ts        分层 SVG 文档生成
```

## 开发

```sh
npm run typecheck   # tsc --noEmit
npm test            # vitest
```

修改示例数据后，重新生成 PBF 测试文件：

```sh
node scripts/make-test-pbf.mjs   # 写入 data/demo.osm.pbf
```

## 路线图

- 自定义样式表（`--style <json>`）
- `--route <ref>` 单条线路高亮
- 道路 / POI 标签、建筑名称
- 越界要素的边界框裁剪
- 重叠区域使用 `evenodd` 填充规则选项
- 电气化 / 轨距 / `usage` 等附加铁路样式

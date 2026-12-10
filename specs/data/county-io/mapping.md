# `county-town-2024-v2` 映射表

> 从 `county-io-2024.json` 的 `chains[].mapping` 展开。证据等级 `reference-table`；
> 标定报告的证据等级是 `脚本`，两者不混写。

## 四条实体链 + 一条服务链

| 链                       | 商品                                                                                       | 行业标签                                                                   | 工序                                                                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 农食链                   | 稻谷 小麦 蔬菜 大豆 生猪 鸡蛋 大米 面粉 挂面 食用油 豆腐 猪肉 熟食 一碗面 一桌菜 茶叶 白酒 | agriculture food-processing catering                                       | grow-rice grow-wheat grow-vegetables grow-soy raise-pig raise-hens mill-rice mill-flour press-oil make-tofu slaughter-pig make-noodles cook-cooked-food cook-bowl-noodles cook-table-meal |
| 建材与建筑链             | 原木 砂石 黏土 板材 砖 水泥 修缮耗材 钢材                                                  | timber building-materials carpentry                                        | log-timber dig-sand dig-clay saw-lumber fire-bricks make-cement make-repair-supplies                                                                                                      |
| 轻工日用链               | 棉花 棉布 成衣 鞋 日化用品 家具 日用品 药品 外部工业品                                     | textiles light-industry carpentry                                          | spin-cotton make-clothes make-shoes make-detergent make-furniture                                                                                                                         |
| 能源机电与修理链         | 电 水 柴油 钢材 五金件 家电 修理服务 工具 化肥 种子 饲料                                   | energy machinery repair                                                    | generate-electricity forge-hardware assemble-appliance repair-appliance repair-tool                                                                                                       |
| 商业/个人/第三空间服务链 | 店铺租金 运输服务 茶水 酒水 住宿 理发 职教课时 球馆时段 包装耗材 外部服务                  | services personal-service logistics retail education health public-service | haul-freight brew-tea pour-wine lodge-night haircut class-hour court-hour                                                                                                                 |

## 四大商业业态

| 业态                                  | 商品/服务                                                    | 场所                            |
| ------------------------------------- | ------------------------------------------------------------ | ------------------------------- |
| 高频补给（超市/菜摊/餐饮）            | 大米 面粉 挂面 蔬菜 猪肉 鸡蛋 食用油 豆腐 熟食 一碗面 一桌菜 | 菜市场 惠民超市 陈记面馆 镇食堂 |
| 耐用品零售（服装/家具/家电/日杂）     | 成衣 鞋 家具 家电 日用品 五金件                              | 成衣铺 家具店 家电行 日杂店     |
| 第三空间休闲（茶馆/小酒馆/球馆/旅馆） | 茶水 酒水 球馆时段 住宿                                      | 河沿茶馆 小酒馆 县球馆 县城旅馆 |
| 个人服务（理发/修理/职教）            | 理发 修理服务 职教课时                                       | 理发店 修理铺 职教中心          |

## 五类 D16 中间品

| 中间品   | 单位     | 说明                              |
| -------- | -------- | --------------------------------- |
| 电       | 千瓦时   | 电网，企业/家庭同价；可装表可包月 |
| 柴油     | 升       | 农机、窑炉、运输燃料              |
| 包装耗材 | 件       | 纸/塑包装，县外采购               |
| 店铺租金 | 平方米月 | 底商上住的真实租金梯度            |
| 运输服务 | 吨公里   | 镇口—地级市货站 35 km             |

# 住房

`housing list` 查看住宅与容量；`housing choose/build/upgrade` 选择住处、自己盖住房或升级。`housing standard/lower` 查看或降低自己的住房标准（不退款、不免欠费）。`housing occupancy` 分开查询登记住所、实际位置、物理可用性和当前使用权；`housing leave` 只退掉本人住所登记，不会传送你。

休息按你实际所在位置和真实完工的住宅结构结算；住宅会磨损，需要真实材料和劳动来维修。别人的建筑能否进入、居住，由它的控制者通过 premises configure 设定（镇上启用时可用 `--residence open` 让任何人有空位就能登记入住）；搬进自己建的或被允许住的房子用 `housing choose`，原住处的名额随之空出。收回许可不会让还存在的屋顶消失。

公共住房的收费与升级门槛可用 `governance housing` 查阅，并通过公共提案、投票和执行修改。
[住房命令](../commands/housing.md) · [房产](../commands/premises.md) · [生活索引](index.md)

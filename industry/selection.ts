// 精选的门槛。评分标准本身写在 prompts/selection-score.md；这里只决定“多少分算入选”。
// 每篇资料由评分模型独立打两次分（0–100），两次之和 ≥ 2 × 门槛才成为精选候选；
// 确认新闻身份与新增价值后，由发布规则决定展示（见 docs/selection.md），卡片上显示两次的平均分。
// 门槛按信源分级区分：官方一手信源的门槛低一些，媒体和个人的高一些。改了门槛或评分提示词，
// 用 scripts/eval-selection.ts 在你自己标注的样本上重跑一遍，再决定上线（见 docs/selection.md）。

export const SELECTION = {
  /**
   * 信源分级 → 入选门槛（平均分）。分级在后台“信源”里给每个源设置：
   *   T1 官方一手（官网、官方博客、机构）· T1_5 官方账号、准官方创作者 · T2 媒体与个人
   * 分级 EXCLUDE_MP 以及这里没有列出的分级，不参与精选评分（只进“全部动态”）。
   */
  thresholds: { T1: 60, T1_5: 65, T2: 70 } as Record<string, number>,
  /**
   * 日报「补充动态」按信源分级的最低分门槛：当核心要闻不足 3 条时，用于补足至合计 3 条。
   * T1 / T1_5 保持与精选线一致，T2 放宽至 65（待扩大样本验证）；不在此表中的分级不参与补选。
   */
  dailyPickThresholds: { T1: 60, T1_5: 65, T2: 65 } as Record<string, number>,
  /**
   * 信源类别 → 门槛下限（当前未启用额外类别门槛，保持空对象）。
   */
  classes: {} as Record<string, { label: string; threshold: number }>,
  /**
   * 没入选、但平均分高于这个数的资料，也用精选的写法（内容理解：标题、摘要、推荐理由）来写，
   * 其余用更便宜的“标题摘要翻译”。
   */
  understandFloor: 50,
  /**
   * 浏览“全部动态”的低分过滤门槛；设为 0 关闭过滤，保持全量展示。
   */
  browseFloor: 0,
} as const;

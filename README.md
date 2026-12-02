# BESSHot

盯住海外储能政策、招标、项目与产业链信源，用模型摘要、打分、精选，把同一件事的多篇报道归到一起，每天早上出一份日报。

线上：<https://besshot.fenglinai.com/>

免费，不用注册。

## 这个站做什么

抓取海外储能的官方公告、招标门户和专业媒体。模型先看是不是储能行业的事、有没有实际信息，再写成中文标题、摘要和推荐理由。营销稿和重复转发进不来。同一件事的多篇报道归到一起。

分类：政策监管、招标采购、项目进展、产业链、市场融资、技术产品。

每天 08:00 出日报，周一出周报，每月 1 日出月报。入选的精选会推到企业微信群。

## 跑起来

需要 [Docker](https://docs.docker.com/get-docker/)，和一个 OpenAI 兼容的模型 API Key（DeepSeek、千问、智谱都可以）。

```bash
git clone https://github.com/fenglin-debug/BESSHot.git
cd BESSHot
node scripts/init-env.ts --llm-key <你的模型 API Key>
docker compose up -d --build
```

打开 <http://localhost:3000>。后台在 `/admin`，管理员密码在 `.env` 的 `ADMIN_PASSWORD` 里。一两分钟后开始有内容，第一次导入的资料大约半小时处理完。

机器上没有 Node、要配域名和 HTTPS，见 [部署](docs/deploy.md)。

## 文案和信源在哪

站点文案与品牌在 [`site/`](site/)，储能行业配置与信源在 [`industry/`](industry/)：

| 文件 | 改什么 |
|---|---|
| `site/site.ts` | 站名、首页文案、关于页、出刊时间、SEO 标题 |
| `site/brand/`、`site/pages/`、`site/changelog.json` | 图标与 Logo、关于页二维码、条款隐私、更新日志 |
| `industry/taxonomy.ts`、`industry/topics.json` | 分类、标签、主题 |
| `industry/sources.json` | 首次启动时导入的信源 |
| `industry/prompts/` | 什么算重要、什么算噪声，以及中文标题、摘要和结构化抽取 |

评分标准和门槛见 [精选与校准](docs/selection.md)。信源怎么配见 [信源](docs/sources.md)。

## 许可

代码使用 [MIT 许可证](LICENSE)。字体和第三方标志的归属见 [NOTICE](NOTICE)。

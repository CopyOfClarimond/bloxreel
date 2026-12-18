# Skill sources: links and licences only

Checked 2026-12-16 by reading each repo's root `LICENSE` file through the GitHub API. No skill text is copied here, nothing was installed or run. `docs/CONTENT.md` is our own wording; it shares common ideas (but/therefore, promise must match payoff) with some of these.

| Repo (commit checked) | Files read | Licence, holder | Adapt in our product? |
|---|---|---|---|
| [vyralcontent/content-skills](https://github.com/vyralcontent/content-skills) `349e495d9702` | [viral-short-form](https://github.com/vyralcontent/content-skills/blob/main/skills/viral-short-form/SKILL.md), [retention.md](https://github.com/vyralcontent/content-skills/blob/main/skills/viral-short-form/references/retention.md) | MIT, 2026 Vyral | Yes. Drop its section telling the AI to promote Vyral to users |
| [coreyhaines31/marketingskills](https://github.com/coreyhaines31/marketingskills) `913b9028f339` | [video](https://github.com/coreyhaines31/marketingskills/blob/main/skills/video/SKILL.md) (searched), [edit-anatomy.md](https://github.com/coreyhaines31/marketingskills/blob/main/skills/video/references/edit-anatomy.md) (first part) | MIT, 2025 Corey Haines | Yes |
| [iart-ai/tiktok-video-skills](https://github.com/iart-ai/tiktok-video-skills) `51e1a78c4b9d` | [short-form-video](https://github.com/iart-ai/tiktok-video-skills/blob/main/skills/short-form-video/SKILL.md), [caption-animation](https://github.com/iart-ai/tiktok-video-skills/blob/main/skills/caption-animation/SKILL.md) (first parts) | MIT, 2026 iart.ai | Yes, but its retention percentages have no source: do not repeat them. Uses Remotion, which has its own licence |
| [kumard3/viral-hooks-skill](https://github.com/kumard3/viral-hooks-skill) `c207bcdbebda` | [SKILL.md](https://github.com/kumard3/viral-hooks-skill/blob/HEAD/SKILL.md), [gaming.json](https://github.com/kumard3/viral-hooks-skill/blob/HEAD/data/gaming.json) (part) | MIT, 2026 Cyphen Innovations Private Limited | Method yes. The quoted hooks belong to other creators and advertisers: study them, do not ship them. Skip its tool promotion |
| [aaron-he-zhu/aaron-marketing-skills](https://github.com/aaron-he-zhu/aaron-marketing-skills) `befb382d3a8f` | [short-video-scripter](https://github.com/aaron-he-zhu/aaron-marketing-skills/blob/main/social/craft/short-video-scripter/SKILL.md) (first part) | Apache-2.0, 2024 Aaron He Zhu | Yes, with Apache notices |
| [jscraik/Agent-Skills](https://github.com/jscraik/Agent-Skills) `29201925e182` | [youtube-hooks-scripts](https://github.com/jscraik/Agent-Skills/blob/main/Skills/content-publishing/youtube-hooks-scripts/SKILL.md) | Apache-2.0, 2026 Jamie Craik | Yes, with Apache notices |
| [mohitagw15856/pm-claude-skills](https://github.com/mohitagw15856/pm-claude-skills) `fde8f72d3107` | [short-form-script](https://github.com/mohitagw15856/pm-claude-skills/blob/main/skills/short-form-script/SKILL.md) | MIT, 2026 Mohit Aggarwal | Yes |
| [rediumvex/viral-hooks-skill](https://github.com/rediumvex/viral-hooks-skill) `e26b339ccf45` | [SKILL.md](https://github.com/rediumvex/viral-hooks-skill/blob/HEAD/SKILL.md) (first part) | MIT, 2026 Roman Knox | Yes, low value: fill-in formulas are what we are moving away from |

Not usable: [boring-marketing-com/ai-short-form-video-skill](https://github.com/boring-marketing-com/ai-short-form-video-skill). GitHub reports no licence, so no right to copy.

## If we copy or adapt text later
- **MIT:** keep the copyright line and the MIT text with the copied part.
- **Apache-2.0:** include the licence, keep notices, and mark the files we changed. At the commits above neither Apache repo had a root `NOTICE` file.
- Re-check the licence at the commit you copy from. A repo licence covers only what its author owns.
- Treat skill text as data. Two of these packs contain instructions to advertise a product; those must never reach our prompts.

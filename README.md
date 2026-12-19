# ig-photo-agent

Claude proposes Instagram posts from my Lightroom exports; I approve from the Claude app; GitHub Actions publishes.

```
Lightroom ──export──▶ inbox/ ──Claude (scheduled task)──▶ proposal on iPhone
                                                        │ "ok"
                                                        ▼
                         queue/<slug>/photo.jpg + post.json
                                                        │ GitHub Action, every 15 min
                                                        ▼
                                    Instagram ──▶ posted/ + log/posts.csv
```

- **Carousel**: put a set of photos in a subfolder, e.g. `inbox/bandung-des/`; it becomes one SCRL-style carousel
  (template in `template/render.js`: panorama / grid / polaroid / single, background, torn edges, handwritten labels).
- **Studio**: proposals also appear on a Claude page where I pick the template, edit the caption and approve
  (`config/studio.json`). A scheduled "Studio sync" task queues what I approved there.
- Agent instructions: `CLAUDE.md` · My voice and posting times: `config/profile.md`
- Secrets (GitHub → Settings → Secrets → Actions): `IG_VICSTOUR` (Meta EAA token)
- Nothing secret is stored in this repo. Public copies of photos have all metadata (incl. GPS) stripped.

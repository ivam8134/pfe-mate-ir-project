# PFE MATE: a multi-agent system for academic information retrieval

**Information Retrieval course project, Group 01**
University Ferhat Abbas Setif 1, Faculty of Sciences, Department of Computer Science (Ing-IA)
Ivam · Ahmia Ikram · Sadki Asma · Laib Nour El Houda. Supervised by Prof. Fouzi Harrag.

PFE MATE turns a research idea into a short report with real sources. A team of agents (Research Scout, Evidence Analyst, Stance Analyst, Critical Reviewer, Report Generator) searches academic papers, extracts evidence sentences, decides whether they support or contradict the idea, reviews the result and writes the report.

| Path | Contents |
|---|---|
| `report.pdf` | Project report (cover + 4 pages) |
| `code.ipynb` | IR core in Python: preprocessing, inverted index, TF-IDF, BM25, LSI, pseudo-relevance feedback, rank fusion, sentence search, stance model, agents, evaluation |
| `data/` | SciFact collection (Wadden et al., EMNLP 2020, CC BY-NC 2.0): 5,183 abstracts, train and dev claims |
| `app/` | The PFE MATE website (Node.js 18+) |
| `PFE_MATE_demo.mp4` | Video of the website |
| `figures/`, `results/` | Figures and result tables from the notebook |
| `docs/report_extended.pdf` | Longer version of the report |

## Results (300 dev claims)
| | |
|---|---|
| BM25 retrieval | MAP 0.63, Recall@3 0.67 |
| Evidence sentence search | F1 0.30 (first-sentences baseline 0.08) |
| Claim verification | accuracy 0.54, macro-F1 0.52 (constant baseline 0.19) |

## Run the notebook
```bash
pip install -r requirements.txt
jupyter notebook code.ipynb      # keep data/ next to the notebook; about 2 minutes on a laptop
```
Optional: set `LLM_PROVIDER` (`gemini`, `ollama` or `openai`) and its key for the LLM summary, and `RUN_LIVE = True` in section 10 for live OpenAlex / Crossref / Semantic Scholar search.

## Run the website
```bash
cd app
npm start        # http://localhost:3000 (demo mode works without any key)
npm test
```
Real mode needs an LLM provider in `app/.env`, for example `GEMINI_API_KEY` and `GEMINI_MODEL`.

# Bengali TTS Spike — candidate evaluation (task 1.5, 2027-01-02)

**প্রশ্ন:** production `/api/tts/edge` এখন Microsoft bn-BD neural voices ব্যবহার করে
(`bn-BD-NabanitaNeural` / `bn-IN` fallback, `src/shared/speechText.ts` + `src/api/routes/tts.ts`)।
Self-hosted Bengali TTS কি edge-tts-এর বিকল্প/উন্নতি হতে পারে?

## Candidate যাচাই (HF API, 2027-01-02)

| Model | Downloads | License (HF card) | আকার / runtime | মন্তব্য |
|---|---|---|---|---|
| `ai4bharat/indic-parler-tts` | ~264k | card-এ স্পষ্ট field নেই — **spike-এর প্রথম ধাপ license যাচাই** | Parler-TTS (T5 tokenizer + autoregressive codec); GPU-বান্ধব, torch দরকার | Indic ভাষাসমূহের জন্য purpose-built; bn support model card-এ আছে |
| `bangla-speech-processing/bangla_tts_female` / `_male` | 311 / 469 | উল্লেখ নেই (**বাণিজ্যিক ঝুঁকি**) | VITS, ছোট | Community fine-tune; license নিশ্চিত না হলে production নয় |
| `swapnillo/Spark-TTS-Bangla-0.5B` (+ GGUF quant) | 18 / 181 | উল্লেখ নেই | 0.5B, GGUF quant আছে | অতি নতুন/অপরিচিত; adoption প্রায় শূন্য |
| `EMTIAZZ/banglabox-bangladeshi-bangla-tts` | 0 | উল্লেখ নেই | — | Spike-এর যোগ্য নয় |

## সিদ্ধান্ত

1. **Production অপরিবর্তিত:** edge-tts bn-BD neural voices-ই থাকছে (Workers/Node দুটোতেই চলে,
   কোনো GPU/sidecar খরচ নেই, ইতিমধ্যে persona+accent mapping টেস্টেড)।
2. **Spike-এর একমাত্র গুরুতর প্রার্থী:** `ai4bharat/indic-parler-tts` — পরের ধাপ Colab T4-এ
   bn নমুনা বানিয়ে (ক) license card যাচাই, (খ) TinyASR bn pack দিয়ে ASR round-trip WER,
   (গ) মানুষের কানে শোনা (স্বাভাবিকতা/উচ্চারণ)। তিনটার একটা fail হলেও edge-tts-ই থাকবে।
3. **Runtime বাস্তবতা:** self-hosted torch মডেল Cloudflare Workers-এ চলবে না — Node/Render
   sidecar service লাগবে (নতুন খরচ + ops)। তাই "ভালো শোনালেই যথেষ্ট নয়" — sidecar-এর
   চলমান খরচ edge-tts-এর শূন্য খরচের বিপরীতে যুক্তি দিতে হবে। Flag-gated (`TTS_BN_ENGINE=edge|parler`)
   adapter ছাড়া production route ছোঁয়া হবে না।

**Status: spike evaluation সম্পন্ন (candidate যাচাই); model listening test = manual (Colab GPU + কান)।**

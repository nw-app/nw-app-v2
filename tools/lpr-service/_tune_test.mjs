// 臨時驗證腳本：合成車牌影像，測試 /preview 與 /recognize（調校 options）
import { createCanvas } from "@napi-rs/canvas";

const BASE = process.env.LPR_URL || "http://127.0.0.1:8099";

function makePlate(text, dark) {
  const cv = createCanvas(480, 140);
  const ctx = cv.getContext("2d");
  ctx.fillStyle = dark ? "#101010" : "#f2f2f2";
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = dark ? "#ffffff" : "#000000";
  ctx.font = "bold 96px Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cv.width / 2, cv.height / 2);
  return cv.toDataURL("image/png");
}

async function post(path, bodyObj) {
  const r = await fetch(BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(bodyObj),
  });
  if (!r.ok) throw new Error(path + " HTTP " + r.status);
  return r.json();
}

const img = makePlate("1051-K7", false);
const opts = { grayscale: true, contrast: 1, invert: false, binarize: true, threshold: 128 };

const prev = await post("/preview", { image: img, options: opts });
console.log("/preview   ok=" + prev.ok + " image=" + (!!prev.image) + " bytes=" + (prev.image ? prev.image.length : 0));

const rec = await post("/recognize", { image: img, options: opts });
console.log("/recognize text=" + rec.text + " conf=" + rec.confidence + " variant=" + rec.variant);

const rec2 = await post("/recognize", { image: img });
console.log("/recognize(無調校) text=" + rec2.text + " conf=" + rec2.confidence + " variant=" + rec2.variant);

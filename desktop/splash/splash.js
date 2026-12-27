const raw = location.hash.slice(1);
const textEl = document.getElementById("text");
const railEl = document.getElementById("rail");
if (raw) {
  let why = raw;
  try { why = decodeURIComponent(raw); } catch {}
  if (textEl) {
    textEl.textContent = why;
    textEl.classList.add("error");
  }
  if (railEl) railEl.classList.add("hide");
}

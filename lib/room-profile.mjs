export const profileDefaults = { sound: true, table: "classic", chips: "classic", avatar: "spade" };

export const avatarCatalog = [
  { id: "spade", suit: "♠", name: "โพดำ", palette: ["#568ec3", "#28486b", "#ffdfa2"] },
  { id: "heart", suit: "♥", name: "โพแดง", palette: ["#e48498", "#743146", "#ffe1c3"] },
  { id: "club", suit: "♣", name: "ดอกจิก", palette: ["#83c998", "#245a45", "#ffe0aa"] },
  { id: "diamond", suit: "♦", name: "ข้าวหลามตัด", palette: ["#f0bf62", "#755322", "#fff0be"] },
  { id: "moon", suit: "☾", name: "จันทร์เสี้ยว", palette: ["#8172d9", "#40316e", "#e5d9fa"] },
  { id: "cosmic", suit: "✦", name: "นักดูดาว", palette: ["#52a7d7", "#242954", "#bdebf8"] },
  { id: "flame", suit: "✸", name: "เปลวไฟ", palette: ["#f88b4b", "#8d3522", "#ffe0a4"] },
  { id: "jade", suit: "✿", name: "สวนหยก", palette: ["#50b89f", "#176354", "#d5f5c0"] },
  { id: "songkran", suit: "✺", name: "สงกรานต์", palette: ["#46bce1", "#225486", "#d0f3fb"], seasonal: true },
  { id: "lantern", suit: "✧", name: "ลอยกระทง", palette: ["#ffc567", "#884666", "#fff0c1"], seasonal: true },
  { id: "winter", suit: "❄", name: "หิมะแรก", palette: ["#8ad6f5", "#355c95", "#edf8ff"], seasonal: true },
  { id: "newyear", suit: "★", name: "ปีใหม่", palette: ["#e8b854", "#513671", "#fff0be"], seasonal: true },
];

export const tableCatalog = [
  { id: "classic", name: "เขียวคลาสสิก", colors: ["#287958", "#103f30"] },
  { id: "midnight", name: "น้ำเงินเข้ม", colors: ["#355c94", "#112747"] },
  { id: "wine", name: "แดงไวน์", colors: ["#95445a", "#441826"] },
];

export const chipCatalog = [
  { id: "classic", name: "คลาสสิก" },
  { id: "contrast", name: "สีตัดชัด" },
  { id: "songkran", name: "สงกรานต์" },
  { id: "lantern", name: "ลอยกระทง" },
  { id: "winter", name: "ฤดูหนาว" },
  { id: "newyear", name: "ปีใหม่" },
];

export const profileValues = {
  table: tableCatalog.map(item => item.id),
  chips: chipCatalog.map(item => item.id),
  avatar: avatarCatalog.map(item => item.id),
};

export function validProfile(value) {
  if (!value || typeof value.sound !== "boolean") return false;
  return Object.entries(profileValues).every(([key, options]) => options.includes(value[key]));
}

export function selectProfile(value) {
  return { sound: value.sound, table: value.table, chips: value.chips, avatar: value.avatar };
}

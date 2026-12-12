const errors:Record<string,string>={
  "The table changed. Try again.":"โต๊ะเพิ่งอัปเดต ลองอีกครั้ง",
  "Open the room link first.":"เปิดจากลิงก์ของโต๊ะแล้วลองอีกครั้ง",
  "The host has not set up the table yet.":"รอแอดมินตั้งโต๊ะ",
  "Enter 2–9 unique names and valid stack and blind amounts.":"ใส่ชื่อที่ไม่ซ้ำกัน 2–9 คน และตรวจยอด Chips กับ SB/BB",
  "Enter a valid chip rate and minimum buy-in.":"ตรวจอัตรา Chips และยอดเติมขั้นต่ำ",
  "Enter an unused player name.":"ใช้ชื่อที่ยังไม่มีในโต๊ะ",
  "The table already has nine seats.":"โต๊ะเต็มแล้ว (สูงสุด 9 คน)",
  "Choose where to insert the player.":"เลือกตำแหน่งของผู้เล่นใหม่",
  "Enter a valid starting stack at least as large as the big blind.":"Chips เริ่มต้นต้องไม่น้อยกว่า BB",
  "Enter the name used for your seat.":"เลือกชื่อที่แอดมินตั้งไว้",
  "Wait for the host to open seating.":"รอแอดมินเปิดให้เข้าที่นั่ง",
  "This seat has already been claimed. Ask the host for its private link.":"ที่นั่งนี้มีคนใช้แล้ว ถ้าเป็นที่นั่งของคุณ ให้ขอ QR คืนที่นั่งจากแอดมิน",
  "This recovery link expired or was already used.":"QR หมดอายุหรือใช้ไปแล้ว ขอ QR คืนที่นั่งใหม่จากแอดมิน",
  "That seat is no longer available.":"ที่นั่งนี้ถูกเอาออกแล้ว",
  "That seat is no longer at the table.":"ที่นั่งนี้ถูกเอาออกแล้ว",
  "The current hand is still in progress.":"รอให้จบมือนี้ก่อน",
  "Finish the current hand before setting up a new table.":"จบมือนี้ก่อนตั้งโต๊ะใหม่",
  "At least two players must have chips.":"ต้องมีผู้เล่นที่มี Chips อย่างน้อย 2 คน",
  "Wait for all players to take their seats.":"รอผู้เล่นเข้าที่นั่งให้ครบ",
  "Select a winner for each pot.":"เลือกผู้ชนะให้ครบทุกกอง",
  "Wait for your turn.":"รอถึงตาคุณแล้วลองอีกครั้ง",
  "That action or amount is unavailable on this turn.":"ตรวจยอดเดิมพันแล้วลองอีกครั้ง",
  "A rebuy is already in progress.":"มีคำขอเติม Chips ค้างอยู่แล้ว",
  "That buy-in is no longer pending.":"คำขอนี้จัดการไปแล้ว",
  "Join a seat before requesting a rebuy.":"เข้าที่นั่งก่อนขอเติม Chips",
  "Enter at least the minimum and an amount that buys 1 to 1,000,000 whole chips.":"ใส่ยอดตั้งแต่ขั้นต่ำและให้ได้ Chips เป็นจำนวนเต็ม",
  "The host must set the buy-in rate first.":"รอแอดมินตั้งอัตรา Chips ก่อน",
  "This result can no longer be undone.":"ย้อนผลมือนี้ไม่ได้แล้ว",
};

export function pokerErrorText(message:string){
  return errors[message]??(/[ก-๙]/.test(message)?message:"ทำรายการไม่สำเร็จ ลองอีกครั้ง");
}

export function pokerMoveText(move:string){
  if(move==="Undid result")return "ย้อนผลมือ";
  if(move.endsWith("Skipped · Sitting out"))return move.replace(/Skipped · Sitting out$/,"พักเล่น");
  return move;
}

export function pokerResultText(result:string){
  if(result==="Hand cancelled · bets returned")return "ยกเลิกมือแล้ว · คืน Chips ครบ";
  if(result==="Winner selection reopened")return "รอเลือกผู้ชนะใหม่";
  return result.endsWith(" wins the pot")?result.replace(/ wins the pot$/," ชนะกองกลาง"):result;
}

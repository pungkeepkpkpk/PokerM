# ยอดเงินในวง | Poker QA

ซอร์สจากสาขา `poker-multi-table-qa` คอมมิต `c9996dd` (เว็บ QA หลายโต๊ะพร้อม Host recovery และ responsive layout)

## รันในเครื่อง

ต้องใช้ Node.js 22.13 ขึ้นไปและ npm

1. รัน `npm ci` แล้ว `npm run build` จากรากโปรเจกต์
2. ใช้คำสั่งด้านล่างกับไฟล์ SQL ใน `drizzle/` ทีละไฟล์ เรียง `0000` ถึง `0004` บนฐานข้อมูล local เปล่า

   ```sh
   node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_workable_ezekiel.sql
   ```

3. คัดลอก `local-dev-vars.example` เป็น `.dev.vars` แล้วรัน `npm run dev`
4. เปิด `http://127.0.0.1:5173/rooms` หรือใช้พอร์ตที่คำสั่งแสดง กดเข้าสู่ระบบเพื่อสร้างโต๊ะด้วยบัญชีจำลองที่มากับโปรไฟล์ portable

การลงชื่อเข้าใช้จำลองทำงานในโหมด dev บน loopback เท่านั้น ตัวแปร `ROOMS_ACCOUNT_IDENTITY=sites` ใช้กับ mock sign-in ในเครื่องหรือกับ Sites ingress ที่ตรวจสอบตัวตนแล้วเท่านั้น หน้า Developer ยังต้องมีเซสชันแอดมินและชื่อที่ตรงกับการตั้งค่าฝั่งเซิร์ฟเวอร์ตาม `PRIVATE-ROOMS-QA.md`

## จุดเริ่มแก้โค้ด

- `app/rooms/` หน้าเล่น, Dealer/Host, สถิติ และ Developer
- `app/api/rooms/route.ts` สิทธิ์และ API หลายโต๊ะ
- `app/poker-table-visuals.tsx` โต๊ะและชิปที่ใช้ร่วมกับหน้า Poker เดิม
- `lib/poker*.mjs` กติกา ยอด Chips, side pot และประวัติมือ
- `drizzle/` และ `db/schema.ts` โครงสร้าง D1
- `PRIVATE-ROOMS-QA.md` การตั้งค่า สิทธิ์ และการย้ายข้อมูล

## รันเทสต์

```sh
node --test tests/poker-session.test.mjs
node tests/rooms-integration.mjs
```

เทสต์ integration ต้องผ่าน `npm run build` ก่อน และจะสร้างฐานข้อมูลทดสอบแบบใช้แล้วทิ้งเอง

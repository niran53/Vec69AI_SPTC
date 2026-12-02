/* =========================================================================
 * config.js  ค่าการเชื่อมต่อ Supabase
 * ใส่ค่าจาก Supabase > Project Settings > API
 * (anon public key ออกแบบให้เปิดเผยได้ ความปลอดภัยควบคุมด้วย RLS ใน supabase/schema.sql)
 * ถ้าเว้นว่าง ผู้ใช้ตั้งค่าได้จากปุ่ม "ฐานข้อมูล" มุมขวาบน หรือระบบจะเก็บข้อมูลในเบราว์เซอร์แทน
 * ========================================================================= */
window.APP_CONFIG = {
  SUPABASE_URL: 'https://hoqckjhctjdkscqyoswc.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhvcWNramhjdGpka3NjcXlvc3djIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNzU3NzYsImV4cCI6MjExMTc1MTc3Nn0.0VYIgvmnAwECRxm3_0wYQmBWcPgXqH1aUzyb-JcGkcM'
};

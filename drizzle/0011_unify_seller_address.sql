UPDATE "settings"
SET "value" = jsonb_set(
  "value",
  '{address}',
  '{"en":"2-14-8 Demo-cho, Chiyoda-ku, Tokyo 100-0000, Japan","ja":"〒100-0000 東京都千代田区デモ町2-14-8","vi":"2-14-8 Demo-cho, Quận Chiyoda, Tokyo 100-0000, Nhật Bản"}'::jsonb,
  true
)
WHERE "key" = 'seller_info';

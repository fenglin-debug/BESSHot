-- WeCom group-robot webhooks are a content-push kind alongside Feishu custom bots.
ALTER TABLE notify_targets DROP CONSTRAINT IF EXISTS notify_targets_kind_check;
ALTER TABLE notify_targets ADD CONSTRAINT notify_targets_kind_check
  CHECK (kind IN ('feishu_webhook', 'feishu_chat', 'log', 'wecom_webhook'));

-- Update the retired NESO feed in place so its articles and fetch history keep their source ID.
UPDATE sources
SET kind = 'web_list',
    config = '{"_aihot":{"initialBackfillLimit":8}}'::jsonb
      || (config - ARRAY['feedUrl', 'summaryIsBody', 'allowCategories', 'denyCategories'])
      || $config${
        "url": "https://www.neso.energy/news-and-events",
        "allowUrlPrefixes": ["https://www.neso.energy/news/"],
        "itemSelector": "#block-views-block-news-block-1 article.node--type-article",
        "linkSelector": "a.article-link[rel='bookmark']",
        "titleSelector": ".article-title",
        "publishedAtRegex": "class=\"published-read\"[^>]*>\\s*(\\d{1,2}\\s+[A-Za-z]+\\s+\\d{4})",
        "publishedAtUtcOffset": "+00:00",
        "detail": { "maxFetches": 8, "titleSelector": "h1", "titleAuthoritative": true }
      }$config$::jsonb,
    cursor = cursor - 'rss',
    health = CASE WHEN enabled THEN 'unknown' ELSE 'paused' END,
    fail_count = 0,
    last_error = NULL,
    next_fetch_at = CASE WHEN enabled THEN now() ELSE next_fetch_at END,
    updated_at = now()
WHERE id = 'rss-neso'
  AND kind = 'rss'
  AND config->>'feedUrl' = 'https://www.neso.energy/rss.xml';

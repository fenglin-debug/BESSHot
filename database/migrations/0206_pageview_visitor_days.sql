-- Short-lived, date-scoped HMAC identifiers; no raw address or UA.
CREATE TABLE pageview_visitor_days (
  day date NOT NULL,
  visitor_hash text NOT NULL,
  PRIMARY KEY (day, visitor_hash)
);

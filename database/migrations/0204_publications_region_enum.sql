ALTER TABLE publications ADD CONSTRAINT publications_region_enum CHECK (region IS NULL OR region IN ('欧洲','北美','拉美','中东','非洲','亚太','南亚','大洋洲','全球')) NOT VALID;

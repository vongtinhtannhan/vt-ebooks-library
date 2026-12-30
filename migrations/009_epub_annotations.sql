ALTER TABLE annotations ADD COLUMN annotation_kind TEXT
    CHECK (annotation_kind IN ('bookmark', 'highlight', 'note'));
ALTER TABLE external_annotations ADD COLUMN annotation_kind TEXT
    CHECK (annotation_kind IN ('bookmark', 'highlight', 'note'));

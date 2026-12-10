-- Gallery uploads used to take their title from the file name ("Screenshot 2026 12 09 at 12.27.59").
-- Clear titles that are camera or screenshot file names; real captions are kept.
UPDATE gallery_items SET title = ''
WHERE title ~* '^(screenshot|screen shot|img|image|dsc|dscn|dcim|pxl|photo|whatsapp image|wa[0-9]|vid|mvimg|snapchat)([ _.-]|[0-9]|$)'
   OR title ~ '^[0-9 ._-]+$'
   OR title ~ '[0-9]{4}[ _.-][0-9]{2}[ _.-][0-9]{2}';
UPDATE gallery_items SET alt_text = NULL WHERE alt_text IS NOT NULL AND alt_text = title AND title = '';

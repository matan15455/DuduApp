# שרת הצוות (Supabase)

הסכמה, ההרשאות והפונקציות נמצאים ב-[migrations](migrations/). הצוות ההתחלתי נמצא ב-[seed.sql](seed.sql). הרקע לתכנון: [docs/team-v2-design.md](../docs/team-v2-design.md).

## הקמה (פעם אחת)

1. **פותחים פרויקט** ב-[supabase.com](https://supabase.com) (התוכנית החינמית מספיקה). אזור מומלץ: `eu-central-1`, הקרוב לישראל.
2. **מפעילים התחברות אנונימית:** Authentication → Sign In / Providers → **Allow anonymous sign-ins**. בשלב הבדיקות כל מכשיר מקבל session אנונימי ובוחר מי הוא.
3. **מפעילים את `pg_net`:** Database → Extensions → **pg_net**. כך השרת שולח push דרך Expo. בלי ההרחבה ההתראות נשמרות ומוצגות רק בתוך האפליקציה.
4. **מריצים את ה-SQL:** ב-SQL Editor מריצים את כל הקבצים שב-`migrations/` לפי הסדר (לפי שם הקובץ), ואחר כך את `seed.sql`.
5. **מחברים את האפליקציה:** מעתיקים מ-Project Settings → API את ה-URL ואת ה-publishable key לקובץ `.env`:
   ```
   EXPO_PUBLIC_SUPABASE_URL=...
   EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...
   ```
   לבילדים של EAS מגדירים את אותם משתנים ב-EAS Environment Variables.
6. **מריצים** `npx expo start --clear`. האפליקציה תציג "מי אתה?".

בלי המשתנים האלה האפליקציה עובדת במצב אישי, כמו קודם.

## לפני שימוש אמיתי

- **סבבים ושעות:** התאריכים ב-`seed.sql` הם placeholders. כל עוד `dev_mode` פעיל, אחראי יכול לתקן אותם גם לתאריכי עבר.
- **התחברות:** כל עוד `settings.dev_mode = true`, כל מכשיר יכול לבחור כל עובד, כולל אחראי. לפני שהצוות עובד עם הסידור האמיתי מחליפים את `dev_claim_employee` בהתחברות מאובטחת ומריצים:
  ```sql
  update public.settings set dev_mode = false;
  ```

## בדיקות

`npm test` מריץ את ה-migration ואת ה-seed על Postgres אמיתי (PGlite) ובודק הרשאות, פרסום אטומי, התנגשות גרסאות ופרטיות של סיבות היעדרות. לא צריך Docker.

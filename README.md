# VR Case Study Platform: Stage 2 (projects, 360 media upload and viewer)

This stage does four things:

- **Projects** that keep each case study's media together (create, rename, delete)
- **Upload** 360° photos and videos into a project (instructors only, with Google sign-in)
- **Media library** for each project, with thumbnails, format details, delete, and "Move to" another project
- **Viewer** that plays any item on a laptop (drag to look) or in a Meta Quest headset (Enter VR)

Media uploaded before projects existed appears under **Unassigned media** until you move it.

## Updating from Stage 1

Paste the new `firestore.rules` into Firestore > Rules (replace the email again) and Publish. It adds the `projects` collection. Storage rules and CORS don't change.

It supports 360° and 180° media, in mono or stereo (top/bottom or side-by-side).

## Files

| File | What it does |
| --- | --- |
| `index.html`, `js/library.js` | Projects, upload and media library |
| `viewer.html`, `js/viewer.js` | WebXR viewer (three.js) |
| `js/firebase-config.js` | **Your Firebase config and instructor email list** |
| `js/firebase.js` | Connects to Firebase; shared helpers |
| `css/styles.css` | Styles |
| `firestore.rules`, `storage.rules` | Security rules to paste into the Firebase console |
| `cors.json` | Lets the viewer read media from Storage |

## Setup (one time)

1. **Create a Firebase project** at console.firebase.google.com.
2. **Upgrade to the Blaze plan.** Cloud Storage now requires it, but the free usage tier still applies. Set a budget alert (for example $5) in Google Cloud Billing so there are no surprises.
3. **Add a web app** (Project settings > Your apps > Web). Copy the config object into `js/firebase-config.js`, and put your email in `ADMIN_EMAILS`.
4. **Authentication** > Sign-in method > enable **Google**. Then Settings > Authorized domains > add `YOUR-USERNAME.github.io`. (`localhost` is already there.)
5. **Firestore Database** > Create database (production mode). Rules tab: paste `firestore.rules`, replace `your.name@tcu.edu` with your email, Publish.
6. **Storage** > Get started. Rules tab: paste `storage.rules`, replace the email, Publish.
   Then set CORS on the bucket, or the viewer can't load media:
   - Open the Google Cloud console for the same project and click the **Cloud Shell** icon (top right).
   - Upload `cors.json` with the Cloud Shell ⋮ menu > Upload.
   - Run (use your bucket name from `firebase-config.js`, `storageBucket`):
     ```
     gcloud storage buckets update gs://YOUR-PROJECT.firebasestorage.app --cors-file=cors.json
     ```
7. **Push to GitHub** and turn on GitHub Pages (Settings > Pages > deploy from the main branch).

## Testing

- **On your laptop:** the pages use JavaScript modules, so they won't run from a double-clicked file. In the project folder run `python3 -m http.server 8000` and open `http://localhost:8000`.
- **On the Quest:** open your `github.io` address in the Quest Browser, pick an item, and press **Enter VR**. Pull either trigger to play or pause video. Hold the Meta button to recenter.

## Video tips

- **MP4 is the safe choice.** H.264 plays everywhere, including laptops, which also lets the uploader make a thumbnail. H.265 (HEVC) gives better quality at high resolutions and plays on the Quest, but many laptop browsers can't preview it.
- **Resolution:** 5.7K (5760×2880) mono is a good ceiling for Quest 2. Quest 3 handles 8K H.265.
- **Aspect ratios** the uploader expects: 360° mono 2:1 · 360° top/bottom 1:1 · 360° side-by-side 4:1 · 180° mono 1:1 · 180° side-by-side 2:1. It warns you if a file doesn't match the format you picked.

## Known limits of this stage

- **Media is publicly readable** by anyone who has a link. That's fine for testing; tighten the read rules before uploading anything sensitive.
- **Deleting a project deletes all of its media.** The page asks first and shows how many files will go.
- **Video plays straight through and loops.** There are no branching, tags or data collection yet.
- **The viewer uses a textured sphere.** WebXR Media Layers would give sharper video on the Quest and is a likely upgrade later.

## Data stored

**Projects** (Firestore `projects` collection): `name`, `description`, `createdBy`, `createdAt`, `updatedAt`.

**Media** (Firestore `media` collection): `projectId`, `title`, `notes`, `kind` (image/video), `projection` (360/180), `stereo` (mono/top-bottom/left-right), `contentType`, `fileName`, `size`, `width`, `height`, `duration`, `storagePath`, `url`, `thumbPath`, `thumbUrl`, `uploadedBy`, `uploadedByUid`, `createdAt`.

Files live in Storage at `media/{itemId}/{fileName}` with a thumbnail at `media/{itemId}/thumb.jpg`.

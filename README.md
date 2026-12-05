# VR Case Study Platform: Stage 6 (hotspots, starting view, title screen)

## Hotspots and starting view (new in Stage 6)

On a project page, each photo or video has an **Edit clip** button (instructors only). It opens `clip.html`, which shows the 360 view, a list of hotspots and a form for the selected one.

**Starting view:** drag the view so the focal point is under the crosshair, then select **Set starting view here**. A dashed "Starting view" frame marks it. On a laptop, the clip opens facing that spot. In the headset, the scene turns left or right so the spot is in front of the student. It isn't tilted up or down, because tilting the world makes people uncomfortable.

**Adding hotspots:** pick a type, then select **Add hotspot at center**; it appears under the crosshair. Drag any marker to move it. Selecting a hotspot in the list turns the view to it.

| Type | What students see |
| --- | --- |
| Info | A title, text and/or an image |
| Label | Text that's always shown in the scene; nothing to click |
| Link | A description and an **Open link** button. Opening it takes the student out of VR into a browser tab |
| Video | An MP4 (uploaded, or a direct link to an .mp4 file) that plays on the panel. YouTube and Vimeo can't play inside VR; use a Link for those |
| Poll | A question with 2–6 answers. Each answer is saved with the student's responses |
| Quiz | A question with 2–6 answers and one marked correct, plus an optional explanation. Students see right or wrong; the answer and whether it was right are saved |

**Timing (videos):** by default a hotspot shows for the whole video. Untick **The whole video** to set **Appears at** and **Disappears at** (minutes:seconds), or play or scrub to a moment and use **Use current time**. The timeline under the view shows each hotspot's window. On photos, hotspots are always shown.

**Save** (or Ctrl/Cmd+S) stores the starting view and hotspots on the clip. **Preview** opens the clip in the viewer in a new tab.

**In the player:** when a student selects a hotspot, the video pauses and the content opens on the panel. Closing it resumes the video. On a **photo with hotspots**, students first see "Look around and explore", with a **Continue** button, so they can open hotspots before the decision appears.

## Title screen (new in Stage 6)

In a project's Scenario section, open **Title screen**. Tick **Show a title screen**, then add a title, a short introduction and an optional image. Save the scenario. Students see it as the first panel, in the headset or on a laptop, with a **Begin** button; the first clip starts after they select it. Keep the text short: it's read in the headset.

**Updating from Stage 5:** publish both rule files again (replace the email in each):
- `storage.rules` in Storage > Rules. It allows hotspot images and videos (`media/{id}/hotspots/…`) and title screen images (`projects/{id}/…`).
- `firestore.rules` in Firestore > Rules. It allows poll and quiz answers in sessions.

---

## Stage 5: responses and reflections

When a signed-in student plays a scenario, everything they do is saved as a **session**: each choice, ratings, written reflections, endings reached, and Go back / Replay / Restart. Instructors previewing without a student sign-in see the same questions, but nothing is saved. The viewer says "Preview: responses aren't saved".

**In the headset, after each choice** (each step can be skipped):
1. **Confidence:** tap 1–5.
2. **What influenced them:** tap one of four options you write.
3. **Why did you choose this?** Select **Write** and the Quest system keyboard opens over the scene. The keyboard's microphone button lets students dictate instead of typing. The text appears on the panel as they go. **Done** saves it, and the next clip plays.

**At an ending:** "What would you do differently?" works the same way. Then **Finish** returns students to their scenario list.

**Set the questions:** in each project's Scenario section, open **Reflection questions**. You can turn each question on or off, reword it, write the four influence options, and set the prompts for the laptop reflection. Save the scenario to apply.

**On a laptop afterward:** on the join page, students see **Your reflections** with each session they've played. **Write reflection** opens their path in order: each decision with the question, their choice, rating, influence and headset reflection, plus a box for a longer reflection. Endings appear along the way, and an overall reflection comes at the end. It saves automatically as they type.

**Reviewing responses:** on **Classes**, use **Show participants**, then **Responses** next to a student. **Export responses (CSV)** downloads one row per decision, ending and overall reflection for the whole class. It opens in Excel and is ready for analysis.

**If a student goes back and chooses again,** both choices are kept. The earlier one is marked "went back and changed" in the review and the CSV, and its column reads "yes".

**Removing a student or deleting a class also deletes their saved responses.** Export first if you need them.

**Typing in the headset** requires Quest Browser 26.1 or later. If the system keyboard isn't available, the written question says so, and students can skip it.

**Updating from Stage 4:** paste the new `firestore.rules` into Firestore > Rules (replace the email again) and Publish. It adds the `sessions` collection under each participant. Nothing else to change in Firebase.

---

## Stage 4: participant sign-in

**Instructors:** click **Classes** in the top bar.
1. **New class:** give it a name and tick the scenarios it includes. The app creates a 6-character class code. Codes leave out 0/O and 1/I, so they're easy to read aloud.
2. Give students the code and the join address shown at the top of the page (`…/join.html`). **Copy join link** gives a link with the code already filled in.
3. **Close class** stops new sign-ins, and **Reopen class** allows them again. **Show participants** lists who has signed in, with first and last sign-in times. **Remove** deletes a student's sign-in so they can sign up again with a new PIN (use this if someone forgets their PIN).
4. You can tick or untick scenarios at any time; students see the change the next time they open their list.

**Students:** open `join.html` in the Quest Browser.
1. Enter the class code.
2. Enter their name (first name and last initial) and a 4-digit PIN. The first time, any 4 digits create their sign-in. After that, the same name and PIN sign them back in.
3. They see their class's scenarios and press **Start**, then **Enter VR**.

Sign-in happens on the regular browser page before entering VR, so students use the normal Quest keyboard. Because headsets are shared, a sign-in ends after **3 hours without use**. There's also a **Sign out** button at the top right; remind students to use it when they finish.

**How the PIN is handled:** the PIN is never stored. The student's ID is a scrambled combination (a SHA-256 hash) of class code + name + PIN. Two students can't sign up under the same name in a class. A 4-digit PIN prevents mix-ups and casual impersonation, but it isn't strong security. Anyone who knows the class code and a student's name could guess PINs, so don't treat it as protection for sensitive data.

**Updating from Stage 3:** paste the new `firestore.rules` into Firestore > Rules (replace the email again) and Publish. It adds the `classes` collection. There are no new Firebase services to turn on.

---

## Stage 3: branching

Each project page has a **Scenario** section (instructors only):

1. **Start with:** pick the first clip.
2. For each clip, choose what happens **when it ends**:
   - **Show a decision:** write the question and up to 4 choices. Each choice goes to a clip in the project, or back to the same clip.
   - **End the scenario:** optionally add a closing message.
   Photos show their decision (or ending) right away.
3. The checklist above the clips flags anything missing: no start clip, choices without text or a destination, and clips that no path reaches.
4. Click **Save scenario**. **Play scenario** then appears at the top of the project page (`viewer.html?project=PROJECT_ID`).

In the player, the decision panel floats in front of the participant. In the headset, they point a controller and pull the trigger; on a laptop, they click. Every decision panel offers **Replay** (watch the clip again) and **Go back** (return to the previous decision). Ending panels add **Restart**. The player starts loading every clip a decision can lead to while the current clip plays, so the next clip starts quickly.

The scenario is stored on the project document (`scenario` field). No rule changes are needed for this stage.

---

## Stage 2: projects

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
| `index.html`, `js/library.js` | Instructor pages: projects, upload, scenario editor, classes |
| `join.html`, `js/join.js`, `js/participant.js` | Student sign-in (class code + name + PIN), scenario list, list of past sessions |
| `reflect.html`, `js/reflect.js` | Student laptop reflection on a past session |
| `js/recorder.js`, `js/reflection-config.js` | Saving sessions; reflection question defaults |
| `viewer.html`, `js/viewer.js`, `js/vr-panel.js` | WebXR viewer and scenario player (three.js) |
| `clip.html`, `js/clip-editor.js` | Clip editor: starting view and hotspots |
| `js/sphere.js`, `js/hotspots.js` | 360 sphere and direction helpers; hotspot markers and content |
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

**Classes** (Firestore `classes/{CODE}`): `name`, `projectIds`, `active`, `createdBy`, `createdAt`. Subcollections: `participants/{id}` (`name`, `nameKey`, `createdAt`, `lastSeen`) and `names/{nameKey}` (`name`, `createdAt`).

**Sessions** (`classes/{CODE}/participants/{id}/sessions/{sessionId}`): `projectId`, `projectName`, `participantName`, `startedAt`, `updatedAt`, `completed`, `decisions` (each: `nodeId`, `nodeTitle`, `prompt`, `choice`, `target`, `targetTitle`, `at`, `superseded`, `confidence`, `influence`, `reflection`), `endings` (`nodeId`, `title`, `message`, `at`, `reflection`), `events` (the full log, including hotspots opened), `hotspots` (poll and quiz answers), `later` (`decisions` by index, `overall`). Times are milliseconds since 1970.

**Media** (Firestore `media` collection): `projectId`, `title`, `view` (`yaw`, `pitch` in degrees), `hotspots` (each: `id`, `type`, `yaw`, `pitch`, `start`, `end`, `title`, `text`, `imageUrl`, `imagePath`, `linkUrl`, `videoUrl`, `videoPath`, `question`, `options`, `correct`, `explanation`), `notes`, `kind` (image/video), `projection` (360/180), `stereo` (mono/top-bottom/left-right), `contentType`, `fileName`, `size`, `width`, `height`, `duration`, `storagePath`, `url`, `thumbPath`, `thumbUrl`, `uploadedBy`, `uploadedByUid`, `createdAt`.

Files live in Storage at `media/{itemId}/{fileName}` with a thumbnail at `media/{itemId}/thumb.jpg`.

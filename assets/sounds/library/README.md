# Default sound library

Every user can pick sounds from here for their pets (Studio → a pet → "Default sounds").

- Each folder is a group: `cat/`, `dog/`. Add more (`bird/`, `rabbit/`…) and they show up as new groups.
- Two folders are for the desktop scene, not for pets, and are not offered as pet voices:
  - `butterfly/`: wings fluttering, played when you tap a plant and its butterflies take off.
  - `ocean/`: waves, a few seconds played when you tap an ocean picture.
- Drop audio files in a folder: `.mp3`, `.m4a`, `.wav`, `.ogg`, `.oga`, `.aac`, `.flac` or `.webm`.
- The file name becomes the sound's name: `happy-meow.mp3` shows as "Happy meow".
- Silence at the start and end is trimmed when played, and each click plays at most 5 seconds.
- Pets with no sounds of their own use their species' folder (`cat/` or `dog/`): one file at random each time they are clicked, never the same one twice in a row. Files with "purr" in the name are only used for purring (when a pet is happy).

The app reads this folder each time the sound list opens, so new files appear without a rebuild (click "Refresh" in the app).
Only add sounds you have the right to share, and list where they came from in CREDITS.md.

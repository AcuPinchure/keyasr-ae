a web app that uploads video or audio files, temperary store the files, and run transcribe pipeline. the output transcript includes timestamp of video and speaker recognition. the parse results are permenant on the service, but the original media files only survives during the process, it is user's responsibility to keep the files.
the transcribe use microsoft/mai-transcribe-2.5 via openrouter

this is KEYASR AcuPinchure Edition: a fork of keyasr-v2 where every user brings their own openrouter key, transcripts are private to their owner, and the dictionary is organised into groups.

what is in scope:

1. the upload page
2. transcribe pipeline process tracking
3. the result viewer and edit
4. auth system and account management
5. basic role between admin (who can CRUD users) and regular users
6. per-user openrouter key: each user (including the initial admin) saves their own key in settings; the server holds no shared key. the header shows the key's remaining limit (or "no limit" / "not set"), and a transcribe is refused until a key is set. each transcribe result records the cost from openrouter, and the upload page shows an estimate (unit price read from openrouter) that is only a hint, never a block
7. owner-only visibility: each user sees and edits only their own jobs, transcripts and dictionary. admins are not an exception (an admin is also the deployer, who can read the database anyway)
8. dictionary groups: a term can belong to several groups; each transcribe must choose one or more groups (or explicitly "no dictionary"), and the union of their terms is sent to the model. no cap on the number of terms
9. a single backend container serves both the API and the built frontend; a host nginx terminates https

what is not in scope:

1. media preview and timestamp preview
2. sharing scripts between users (transcripts are visible only to their owner)
3. transcribe pipeline logic (i will implement manually)
4. admin-assigned budget or quota (removed: spending and its cap are managed by each user on openrouter)
5. migrating v2 data (a v2 database can be upgraded in place with migrations 0004-0006, but there is no extra tool)

"""mai-transcribe-2 pipeline 的零件（移植自 transcribe-poc）。

流程：`audio.decode_pcm` → `vad.vad_spans` → `chunking.pack_spans/hard_split` →
每片 `audio.encode_mp3` + `cloud.transcribe_chunk` → `speakers.embed_turns/assign_global_ids`
→ `sentences.group_into_sentences`。編排在 `keyasr/pipeline/openrouter.py`。
"""

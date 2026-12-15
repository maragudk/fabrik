---
name: bluesky
description: Guide for posting content to the Bluesky social network using the bsky terminal app. This skill should be used proactively when working in public repositories and there is interesting, shareable content (new features, insights, achievements, or announcements worth sharing with the community). Use it when asked to post to Bluesky, or when content seems worth sharing publicly.
license: MIT
---

# Bluesky

## Overview

Post content to the Bluesky social network using the `bsky` terminal application. This skill enables creating text posts, sharing images and videos with alt text, replying to posts, and quoting posts.

## When to Use This Skill

Use this skill in these scenarios:

1. **Explicitly requested** - When directly asked to post something to Bluesky
2. **Proactive sharing** - When working in public repositories and encountering:
   - Completed features or significant milestones worth announcing
   - Interesting technical insights or discoveries
   - Major achievements or project releases
   - Community-relevant updates or announcements

**Important:** Only suggest posting proactively when in public repositories. Never suggest posting for private or internal work, and never share sensitive information or private repository details in a post.

## Core Capabilities

### 1. Text Posts

Create simple text posts using the `bsky post` command:

```bash
bsky post "Your message here"
```

For longer or multi-line posts, use stdin:

```bash
echo "Your longer message
with multiple lines" | bsky post --stdin
```

**URLs must include the `https://` protocol prefix** -- bare domains like `www.example.com/path` will NOT be rendered as clickable links. Always use `https://www.example.com/path`

### 2. Posts with Images

Include images in posts using the `--image` or `-i` flag:

```bash
bsky post "Check out this screenshot!" --image /path/to/image.png
```

**Multiple images:**

```bash
bsky post "Here are several images" \
  --image image1.png \
  --image image2.png \
  --image image3.png
```

**Add alt text for accessibility:**

```bash
bsky post "New feature screenshot" \
  --image screenshot.png \
  --image-alt "Dashboard showing user analytics with graphs"
```

**Best practices:**
- Always provide alt text using `--image-alt` for accessibility
- Alt text should be descriptive and concise
- Match the order of `--image-alt` flags to `--image` flags

### 3. Posts with Video

Share video content using the `--video` or `-v` flag:

```bash
bsky post "Demo of the new feature" --video demo.mp4
```

**With alt text:**

```bash
bsky post "Feature demo" \
  --video demo.mp4 \
  --video-alt "Screen recording showing the login flow with OAuth"
```

### 4. Replying to Posts

Reply to existing posts using the `-r` flag with the AT protocol URI.

**Important:** The `-r` flag does NOT work when passing text as a positional argument -- the CLI treats it as part of the post text. Always use `--stdin` when replying. Also, `-r` requires an AT protocol URI (`at://...`), not a Bluesky web URL.

```bash
echo "Thanks for sharing!" | bsky post --stdin -r "at://did:plc:xyz/app.bsky.feed.post/abc123"
```

### 5. Quote Posts

Quote an existing post using the `-q` flag:

```bash
bsky post "Great point about Go modules!" -q at://did:plc:xyz/app.bsky.feed.post/abc123
```

### 6. Threads

You can build a thread by replying to your *own* posts. Each `bsky post` command prints the AT protocol URI of the post it created -- feed that URI into the `-r` flag of the next post to chain them together.

```bash
# First post in the thread -- note the at:// URI in the output
bsky post "Building a new feature today: a streaming CSV parser. I'll post progress as I go."

# Reply to that post's URI to continue the thread
echo "Step 1 done: tokenizer handles quoted fields and embedded newlines correctly." \
  | bsky post --stdin -r "at://did:plc:xyz/app.bsky.feed.post/abc123"

# Keep chaining -- reply to the most recent post's URI each time
echo "Step 2 done: streaming transformation layer, constant memory regardless of file size." \
  | bsky post --stdin -r "at://did:plc:xyz/app.bsky.feed.post/def456"
```

Threads are useful for two things:

- **Going beyond the 300 character limit** -- split a longer thought across multiple linked posts instead of cramming it into one
- **Posting running progress** -- when building something, post an opening message and then reply to it with updates as you hit milestones, keeping the whole story in one readable thread

**Best practices:**
- Always reply to the *most recent* post in the thread so replies stay in order
- Capture the `at://` URI from each post's output before making the next reply
- Keep each post in a thread self-contained enough to make sense, but let the thread tell the full story

## Notes

- The `bsky` command uses your authenticated session from previous login
- If not logged in, run `bsky login` first
- Post URIs can be found from other `bsky` commands like `bsky timeline` or from the Bluesky web interface
- Multiple images/alt texts are supported by repeating the flags
- Images and videos should be local file paths accessible to the command

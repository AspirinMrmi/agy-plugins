---
name: mac-books
description: Connect to macOS Apple Books library and open an interactive EPUB/PDF book reader in Antigravity's side panel (`aux_pane`) or global sidebar. Use when the user asks to read books, open Mac Books / Apple Books in the sidebar, browse their bookshelf, search or summarize chapters from their local Apple Books library, or jump to a specific book/chapter.
---

# Mac Books Reader

When the user wants to read a book in Antigravity's side panel, browse their Mac Books (Apple Books) library, or read/discuss a specific book or chapter:

1. **Open the Side-Panel Reader (`open_books`)**:
   - Call `open_books` on MCP server `mac-books_books` via `call_mcp_tool`.
   - You can pass `{}` to open the bookshelf (or resume their last book), or pass `{"query": "<书名关键词>"}` / `{"bookId": "<id>", "chapterIndex": 0}` to jump directly into a matching book and chapter in the right-hand Side Panel (`aux_pane`).
2. **List or Read Book Content for AI Discussion (`list_mac_books` / `read_book_chapter`)**:
   - When the user asks what books are in their Mac Books library, call `list_mac_books` on `mac-books_books`.
   - When the user asks you to summarize, explain, or search a chapter in one of their books, call `read_book_chapter` (passing `bookId` or `query`, and optional `chapterIndex` or `searchQuery`) on `mac-books_books`.
3. **Helpful Tips for the User**:
   - They can also open **Mac Books** anytime from the Side Panel `+` menu or left global sidebar, right-click the **Mac Books** tab to **Pin Tab** while coding/chatting, and select any text inside the reader to **引用到对话** (attach as context pill) or **问 AI 解读**.

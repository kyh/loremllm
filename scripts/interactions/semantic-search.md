# Semantic Search in LoremLLM

LoremLLM matches questions by **meaning**, not by wording.

## 🧠 How It Works

1. **Saving**
   - When you save an interaction, we turn its question into an embedding
   - An embedding is a list of numbers that captures what the text means

2. **Matching**
   - When a question comes in, we embed it the same way
   - The stored question closest to it wins, and its answer streams back

3. **Refusing Weak Matches**
   - By default, the closest answer always wins
   - Set a match threshold, and anything below it gets a 404 instead

## ✨ Example

```
Stored: "What is LoremLLM?"
Also matches:
- "Tell me about LoremLLM"
- "Explain what LoremLLM does"
- "What's this platform for?"
```

No need to store every way of asking!

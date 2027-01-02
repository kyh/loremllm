# Troubleshooting Guide

Let's get your endpoint working! The error's `type` says which of these it is:

## ❌ `mock-not-found` (404)

**Cause:** No collection has that id

- ✅ Copy the Collection ID from the dashboard again
- ✅ Check that the collection wasn't deleted

## ❌ `no-scenario-matched` (404)

**Cause:** Nothing in the collection is close enough to the question

- ✅ Check that the collection has interactions
- ✅ Lower its match threshold
- ✅ Add an interaction for that question

## ❌ `forbidden` (403)

**Cause:** The collection is private

- ✅ Choose "Make public" in the dashboard

## ❌ `loremllm-rate-limit` (429)

**Cause:** More than 600 questions in a minute

- ✅ Wait a minute
- ✅ In tests, use the npm packages, which have no limit

## 🆘 Still stuck?

Open an issue on [GitHub](https://github.com/kyh/loremllm/issues) or read about [errors](https://www.loremllm.com/docs/reference/errors) in the docs.

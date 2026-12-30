/** The code `loremllm login` prints for the same request, so a person can compare the two. */
export const matchingCode = (request: string) =>
  `${request.slice(0, 4)}-${request.slice(4, 8)}`.toUpperCase();

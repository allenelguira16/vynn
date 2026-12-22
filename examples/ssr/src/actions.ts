export async function saveMessage(message: string) {
  "use server";

  await Promise.resolve();
  return "Saved on the server: " + message;
}

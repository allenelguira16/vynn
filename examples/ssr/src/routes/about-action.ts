export async function saveAboutMessage(message: string) {
  "use server";

  await Promise.resolve();
  return "Saved from the lazy route: " + message;
}

// Sends files one after another and waits longer after every failure.
export async function uploadAll(files, send, attempts = 4) {
  const failed = [];
  for (const file of files) {
    let delay = 500;
    for (let n = 1; n <= attempts; n++) {
      try {
        await send(file);
        break;
      } catch (error) {
        if (n === attempts) failed.push(file);
        else await new Promise((r) => setTimeout(r, delay));
        delay *= 2;
      }
    }
  }
  return failed;
}

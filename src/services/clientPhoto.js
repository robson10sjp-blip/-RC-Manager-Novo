// O canvas reduz a imagem, respeita a orientação que o navegador decodificou e remove metadados.
export async function prepareClientPhoto(file) {
  if (!file || file.size > 25 * 1024 * 1024) throw new Error("Foto muito grande. Tire outra foto.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error("Não consegui abrir a foto. Tire outra foto ou use uma imagem JPG.")); image.src = url; });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("Imagem inválida.");
    const ratio = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Não foi possível preparar a foto.");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let output = canvas.toDataURL("image/jpeg", 0.82);
    if (output.length > 1_600_000) output = canvas.toDataURL("image/jpeg", 0.62);
    if (output.length > 1_600_000) throw new Error("Foto grande demais. Tire outra foto.");
    return output;
  } finally { URL.revokeObjectURL(url); }
}
export async function readClientPhoto(user, image, signal) {
  if (!user) throw new Error("Entre novamente no RC Premium.");
  const response = await fetch("/.netlify/functions/client-photo", {
    method: "POST", cache: "no-store", signal,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + await user.getIdToken() },
    body: JSON.stringify({ image }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.fields) throw new Error(data.message || "Não consegui ler a ficha. Confira sua conexão ou preencha manualmente.");
  return data.fields;
}

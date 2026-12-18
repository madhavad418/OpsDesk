import mongoose from "mongoose";
import { Readable } from "stream";
import { dbConnect } from "./db";

let bucket: mongoose.mongo.GridFSBucket | null = null;

export async function getBucket(): Promise<mongoose.mongo.GridFSBucket> {
  await dbConnect();
  if (!bucket) {
    bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db!, {
      bucketName: "documents",
    });
  }
  return bucket;
}

export async function uploadToGridFS(
  file: File,
  metadata: Record<string, unknown>
): Promise<{ gridId: mongoose.Types.ObjectId; size: number }> {
  const b = await getBucket();
  const buffer = Buffer.from(await file.arrayBuffer());
  return new Promise((resolve, reject) => {
    const upload = b.openUploadStream(file.name, { metadata });
    Readable.from(buffer)
      .pipe(upload)
      .on("error", reject)
      .on("finish", () => resolve({ gridId: upload.id, size: buffer.length }));
  });
}

export async function downloadFromGridFS(
  gridId: mongoose.Types.ObjectId
): Promise<Buffer> {
  const b = await getBucket();
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    b.openDownloadStream(gridId)
      .on("data", (c) => chunks.push(c))
      .on("error", reject)
      .on("end", () => resolve(Buffer.concat(chunks)));
  });
}

export async function deleteFromGridFS(gridId: mongoose.Types.ObjectId): Promise<void> {
  const b = await getBucket();
  try {
    await b.delete(gridId);
  } catch {
    // already gone — fine
  }
}

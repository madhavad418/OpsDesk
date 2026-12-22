import { Schema, models, model, type Model, type InferSchemaType } from "mongoose";
import { topics } from "./daily-rules";

const item = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, required: true },
    employeeId: Schema.Types.ObjectId,
    creator: { type: String, required: true },
    kind: { type: String, enum: [...topics, "Historical request"] as const, required: true },
    date: { type: String, required: true },
    shift: String,
    minutes: Number,
    endDate: String,
    selected: { type: [String], default: [] },
    text: { type: String, required: true },
    stage: { type: String, required: true },
    assigned: String,
    hrBy: String,
    archived: { type: Boolean, default: false },
    votes: { type: Map, of: String, default: {} },
    // Documents the worker attached to this request (driver portal).
    documents: { type: [{ id: Schema.Types.ObjectId, title: String, _id: false }], default: [] },
    history: [{ actor: String, action: String, note: String, at: Date }],
  },
  { timestamps: true, optimisticConcurrency: true },
);
item.index({ projectId: 1, employeeId: 1, updatedAt: -1 });
type Item = InferSchemaType<typeof item>;
const confirmation = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, required: true },
    employeeId: { type: Schema.Types.ObjectId, required: true },
    date: { type: String, required: true },
    shift: { type: String, required: true },
    ot: Boolean,
    actor: Schema.Types.ObjectId,
  },
  { timestamps: true },
);
confirmation.index({ projectId: 1, employeeId: 1, date: 1 }, { unique: true });
export const ShiftConfirmation =
  (models.ShiftConfirmation as Model<InferSchemaType<typeof confirmation>>) ??
  model("ShiftConfirmation", confirmation);
export const DailyItem = (models.DailyItem as Model<Item>) ?? model("DailyItem", item);

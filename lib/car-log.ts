import { Schema, models, model, type Model, type InferSchemaType } from "mongoose";

/* One key handover: a Depot Ops specialist gives a driver a car's key at the
 * start of a shift, and at the end receives the key and the BFL back and
 * checks the car. Stored in "carlogs", the collection the records imported
 * from the old Daily check already use, so those show in the Car register too.
 * Times are project-local "H:MM" text as the old app stored them. */
const carLog = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, required: true },
    date: { type: String, required: true }, // shift date YYYY-MM-DD
    cohort: String, // shift label, e.g. "SHIFT 1 -"
    shift: String, // "08:00-17:00"
    car: { type: String, required: true }, // vehicle code = key number
    plate: String,
    employeeId: Schema.Types.ObjectId,
    ldap: String,
    name: String,
    givenAt: String,
    givenBy: String,
    givenById: Schema.Types.ObjectId,
    retAt: { type: String, default: "" }, // "" = key still out
    returnedAt: Date,
    checkedBy: { type: String, default: "" },
    checkedById: Schema.Types.ObjectId,
    key: { type: String, default: "" }, // "Yes" | "No": key returned
    bfl: { type: String, default: "" }, // "Yes" | "No": BFL returned
    check: { type: String, default: "" }, // "OK" | "Not OK"
    problems: { type: [String], default: [] },
    note: { type: String, default: "" },
    fix: { type: String, default: "" }, // "Yes" once a Not OK car is fixed
    fixNote: { type: String, default: "" },
    fixedAt: { type: String, default: "" },
    fixedBy: { type: String, default: "" },
    dcId: String, // id in the old Daily check (imported records)
  },
  { timestamps: true, collection: "carlogs" },
);
carLog.index({ projectId: 1, date: -1 });
carLog.index({ projectId: 1, car: 1, createdAt: -1 });

export type CarLogDoc = InferSchemaType<typeof carLog>;
export const CarLog = (models.CarLog as Model<CarLogDoc>) ?? model("CarLog", carLog);

export const CAR_PROBLEMS = [
  "Exterior damage", "Interior dirty", "Low charge", "Warning light", "Sensor / camera", "Tyre", "Missing item", "Other",
] as const;

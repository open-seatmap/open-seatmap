// The types of schema.generated.js, which scripts/build-schema.mjs writes.

/** One refusal of the compiled schema. */
export interface SchemaError {
  /** A JSON Pointer to the place in the document. */
  instancePath: string;
  schemaPath: string;
  keyword: string;
  params: Record<string, unknown>;
}

/**
 * Whether a document matches spec/v1/chart.schema.json. After a refusal,
 * `errors` holds the errors of the first keyword that failed.
 */
declare const validate: {
  (data: unknown): boolean;
  errors?: SchemaError[] | null;
};

export { validate };
export default validate;

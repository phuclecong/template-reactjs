/**
 * A minimal Page component fixture for exercising publishing end-to-end
 * (ADR-0028). It ships only the implementation; the `reports` Page definition
 * is created at runtime, so this file is not a Page by itself.
 */
export default function ReportsPage() {
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Reports</h1>
      <p className="text-muted-foreground">
        This is the Reports fixture Page. It exists so publishing can be tested
        against a build that ships both a Page component and a Page manifest.
      </p>
    </main>
  )
}

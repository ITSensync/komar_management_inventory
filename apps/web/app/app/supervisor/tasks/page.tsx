import { SupervisorTasksPage } from "@/components/supervisor-tasks";

export default async function Page({ searchParams }: { searchParams: Promise<{ kind?: string; filter?: string }> }) {
  const params = await searchParams;
  return <SupervisorTasksPage initialKind={params.kind || "all"} initialFilter={params.filter || "all"}/>;
}

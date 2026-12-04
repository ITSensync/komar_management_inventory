import { PrintJobPage } from "@/components/print-job-page";

export default async function Page({ params, searchParams }: {
  params: Promise<{ printJobId: string }>;
  searchParams: Promise<{ sessionId?: string }>;
}) {
  const { printJobId } = await params;
  const { sessionId } = await searchParams;
  return <PrintJobPage printJobId={printJobId} sessionId={sessionId}/>;
}

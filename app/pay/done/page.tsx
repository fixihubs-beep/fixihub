import { PosDone } from "@/components/shop";
export default async function Page({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref } = await searchParams;
  return <PosDone reference={typeof ref === "string" ? ref.slice(0, 20) : ""} />;
}

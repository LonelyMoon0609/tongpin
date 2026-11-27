import { createFileRoute } from "@tanstack/react-router";
import { ListenApp } from "@/components/listen/listen-app";

export const Route = createFileRoute("/r/$code")({ component: RoomPage });

function RoomPage() {
  const { code } = Route.useParams();
  return <ListenApp initialRoom={code} />;
}

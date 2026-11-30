import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { FUNNEL_EVENTS, type FunnelEvent } from "@/lib/analytics";
import { useToast } from "@/hooks/use-toast";

interface FunnelRow {
  event: string;
  total: number;
  desktop: number;
  mobile: number;
  tablet: number;
}

const LABELS: Record<FunnelEvent, string> = {
  view_equipment_click: "Clicked to see equipment (homepage)",
  product_open: "Opened a product",
  book_now_click: "Rent Now / Add to Cart",
  whatsapp_click: "Clicked WhatsApp",
  checkout_started: "Opened checkout",
  payment_page_opened: "Went to the payment page",
};

const PERIODS = [7, 30] as const;

/** Anonymous click counts (site_events). Read-only; get_site_funnel() checks is_admin(). */
const AdminFunnelPage = () => {
  const { toast } = useToast();
  const [days, setDays] = useState<(typeof PERIODS)[number]>(7);
  const [rows, setRows] = useState<FunnelRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stale = false;
    setRows(null);
    setFailed(false);
    // The generated types predate this function; regenerate types.ts to drop the cast.
    (supabase.rpc as unknown as (fn: string, args: Record<string, unknown>) =>
      PromiseLike<{ data: FunnelRow[] | null; error: { message: string } | null }>).call(
      supabase, "get_site_funnel", { p_days: days },
    ).then(({ data, error }) => {
      if (stale) return;
      if (error) {
        setFailed(true);
        toast({ title: "Error", description: error.message, variant: "destructive" });
      }
      setRows(data ?? []);
    });
    return () => { stale = true; };
  }, [days, toast]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold font-heading">Funnel</h1>
        <div className="flex gap-2">
          {PERIODS.map((d) => (
            <Button key={d} size="sm" variant={d === days ? "default" : "outline"} aria-pressed={d === days} onClick={() => setDays(d)}>
              Last {d} days
            </Button>
          ))}
        </div>
      </div>

      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Step</TableHead>
              <TableHead className="text-right">Count</TableHead>
              <TableHead className="text-right">Desktop</TableHead>
              <TableHead className="text-right">Mobile</TableHead>
              <TableHead className="text-right">Tablet</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {FUNNEL_EVENTS.map((event) => {
              const row = rows?.find((r) => r.event === event);
              const cell = (n: number | undefined) =>
                !rows ? <Skeleton className="ml-auto h-4 w-10" /> : failed ? "—" : (n ?? 0).toLocaleString("en-GB");
              return (
                <TableRow key={event}>
                  <TableCell className="font-medium">{LABELS[event]}</TableCell>
                  <TableCell className="text-right font-semibold">{cell(row?.total)}</TableCell>
                  <TableCell className="text-right">{cell(row?.desktop)}</TableCell>
                  <TableCell className="text-right">{cell(row?.mobile)}</TableCell>
                  <TableCell className="text-right">{cell(row?.tablet)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      <p className="text-xs text-muted-foreground">
        These are anonymous clicks, not people: one visitor can count several times. Kept for 90 days.
      </p>
    </div>
  );
};

export default AdminFunnelPage;

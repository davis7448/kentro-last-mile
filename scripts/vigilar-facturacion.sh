#!/usr/bin/env bash
# Vigila que Kentro siga con facturacion de Google Cloud y avisa por WhatsApp a David.
#
# Por que existe: la cuenta 017082-801D86-02D0F4 se cerro el 2026-11-07, el 2026-12-01 y el 2026-12-04
# (cobro rechazado). Con ella cerrada TODAS las functions responden 500 "billing is disabled" y nadie se
# enteraba hasta que un mensajero no podia entregar o no se podia asignar ruta.
#
# Corre desde cron en este VPS (fuera de Google, asi avisa aunque Google este caido), cada 10 min.
# Avisa al pasar a FALLA, repite cada hora mientras siga y avisa al recuperarse.
# El canal es la linea de WhatsApp de ADMA Importaciones via Chatwoot (credenciales del bot closer-adma):
# con la ventana de 24 h abierta manda texto; cerrada, la plantilla `alerta_kentro`
# (y si Meta aun no la aprobo, `aviso_pendientes`).
#
# Uso: scripts/vigilar-facturacion.sh            (normal)
#      scripts/vigilar-facturacion.sh --probar   (manda un mensaje de prueba y sale)
set -uo pipefail

CUENTA=017082-801D86-02D0F4
PROYECTO=kentro-last-mile
ENV_BOT=/root/.openclaw/workspace/closer-adma/.env
CW_API=https://crm.admacompany.com/api/v1/accounts/1
CONVERSACION=469          # David <-> ADMA Importaciones (inbox 1)
NOMBRE=David
ESTADO_DIR=/root/.local/state/kentro-vigia
REPETIR_CADA=3600         # segundos entre recordatorios mientras siga caido
GCLOUD=/usr/bin/gcloud

mkdir -p "$ESTADO_DIR"
LOG="$ESTADO_DIR/vigia.log"
log() { echo "$(date -u +%FT%TZ) $*" >>"$LOG"; }

CW_TOKEN=$(grep '^CW_ADMIN_TOKEN=' "$ENV_BOT" | cut -d= -f2-)
H=(-H "api-access-token: $CW_TOKEN" -H "Content-Type: application/json")

json() { python3 -c 'import json,sys; print(json.dumps(json.loads(sys.argv[1]), ensure_ascii=False))' "$1"; }

plantilla() { # nombre, parametros-json, texto-visible
  local cuerpo
  cuerpo=$(python3 -c '
import json,sys
print(json.dumps({"content":sys.argv[3],"message_type":"outgoing","template_params":{
  "name":sys.argv[1],"category":"UTILITY","language":"es","processed_params":{"body":json.loads(sys.argv[2])}}},ensure_ascii=False))' "$1" "$2" "$3")
  curl -s -o /dev/null -w '%{http_code}' -X POST "${H[@]}" --data-binary "$cuerpo" "$CW_API/conversations/$CONVERSACION/messages"
}

estado_mensaje() { # id -> status|error, esperando a que Meta conteste
  sleep 40
  curl -s "${H[@]}" "$CW_API/conversations/$CONVERSACION/messages" | python3 -c "
import sys,json
for m in json.load(sys.stdin)['payload']:
    if str(m['id'])=='$1': print(m.get('status'), (m.get('content_attributes') or {}).get('external_error') or '')"
}

avisar() { # detalle (frase sin punto final)
  local detalle=$1 abierta id st
  abierta=$(curl -s "${H[@]}" "$CW_API/conversations/$CONVERSACION" | python3 -c "import sys,json; print(json.load(sys.stdin).get('can_reply'))")
  if [ "$abierta" = "True" ]; then
    id=$(python3 -c 'import json,sys; print(json.dumps({"content":sys.argv[1],"message_type":"outgoing"},ensure_ascii=False))' "⚠️ Kentro: $detalle." \
      | curl -s -X POST "${H[@]}" --data-binary @- "$CW_API/conversations/$CONVERSACION/messages" | python3 -c "import sys,json; print(json.load(sys.stdin).get('id',''))")
    log "texto enviado id=$id: $detalle"
    return 0
  fi
  plantilla alerta_kentro "$(python3 -c 'import json,sys; print(json.dumps({"1":sys.argv[1],"2":sys.argv[2]},ensure_ascii=False))' "$NOMBRE" "$detalle")" \
    "Hola $NOMBRE, alerta de la plataforma Kentro: $detalle. Revisa la consola de Google Cloud." >/dev/null
  id=$(curl -s "${H[@]}" "$CW_API/conversations/$CONVERSACION/messages" | python3 -c "import sys,json; print(json.load(sys.stdin)['payload'][-1]['id'])")
  st=$(estado_mensaje "$id")
  log "plantilla alerta_kentro id=$id estado=[$st]: $detalle"
  case "$st" in failed*|"")
    # Meta aun no aprobo alerta_kentro (o la rechazo): la de siempre, que ya esta aprobada.
    plantilla aviso_pendientes "{\"1\":\"$NOMBRE\",\"2\":\"1\"}" \
      "Hola $NOMBRE, tienes 1 pendiente(s) de ADMA Importaciones esperando tu respuesta. Responde este mensaje para ver el detalle." >/dev/null
    # El detalle queda como nota privada en Chatwoot: la plantilla no lo lleva.
    python3 -c 'import json,sys; print(json.dumps({"content":sys.argv[1],"private":True,"message_type":"outgoing"},ensure_ascii=False))' "⚠️ Kentro: $detalle." \
      | curl -s -o /dev/null -X POST "${H[@]}" --data-binary @- "$CW_API/conversations/$CONVERSACION/messages"
    log "respaldo aviso_pendientes enviado"
  ;; esac
}

if [ "${1:-}" = "--probar" ]; then
  avisar "esto es una prueba del aviso de facturacion; si lo recibes, el aviso funciona"
  tail -3 "$LOG"; exit 0
fi

# --- Chequeos -----------------------------------------------------------------------------------
problemas=()
abierta=$(timeout 60 $GCLOUD billing accounts describe "$CUENTA" --format='value(open)' 2>/dev/null)
[ "$abierta" = "False" ] && problemas+=("la cuenta de facturacion $CUENTA esta cerrada")
habilitada=$(timeout 60 $GCLOUD billing projects describe "$PROYECTO" --format='value(billingEnabled)' 2>/dev/null)
[ "$habilitada" = "False" ] && problemas+=("el proyecto no tiene facturacion habilitada")
errores=$(timeout 150 $GCLOUD logging read 'textPayload:"billing is disabled"' --project "$PROYECTO" \
  --freshness=15m --limit 5 --format='value(timestamp)' 2>/dev/null | wc -l)
[ "${errores:-0}" -gt 0 ] && problemas+=("las funciones responden error de facturacion ($errores en 15 min)")

# Si gcloud no contesto nada (red, sesion), no es una caida de Kentro: no se avisa.
if [ -z "$abierta" ] && [ -z "$habilitada" ]; then log "gcloud sin respuesta; no se evalua"; exit 0; fi

ahora=$(date +%s)
previo=$(cat "$ESTADO_DIR/estado" 2>/dev/null || echo OK)
ultimo=$(cat "$ESTADO_DIR/ultimo_aviso" 2>/dev/null || echo 0)
hora_co=$(TZ=America/Bogota date +'%-I:%M %p')

if [ ${#problemas[@]} -gt 0 ]; then
  detalle="$(IFS=';'; echo "${problemas[*]}" | sed 's/;/ y /g') (revisado a las $hora_co)"
  if [ "$previo" = "OK" ] || [ $((ahora - ultimo)) -ge $REPETIR_CADA ]; then
    avisar "$detalle"
    echo "$ahora" >"$ESTADO_DIR/ultimo_aviso"
  fi
  echo FALLA >"$ESTADO_DIR/estado"
  log "FALLA: $detalle"
else
  if [ "$previo" = "FALLA" ]; then
    avisar "la facturacion volvio y las funciones responden de nuevo a las $hora_co; revisa los pedidos que entraron durante la caida"
  fi
  echo OK >"$ESTADO_DIR/estado"
  log "OK"
fi

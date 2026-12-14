#!/bin/sh

. "$IPKG_INSTROOT/usr/share/libubox/jshn.sh"

# paths

## home
HOME_DIR="/etc/momo"
PROFILES_DIR="$HOME_DIR/profiles"
SUBSCRIPTIONS_DIR="$HOME_DIR/subscriptions"

## run
RUN_DIR="$HOME_DIR/run"
RUN_PROFILE_PATH="$RUN_DIR/config.json"

## ucode
UCODE_DIR="$HOME_DIR/ucode"
INCLUDE_UC="$UCODE_DIR/include.uc"
MIXIN_UC="$UCODE_DIR/mixin.uc"
HIJACK_UT="$UCODE_DIR/hijack.ut"

## scripts
SH_DIR="$HOME_DIR/scripts"
INCLUDE_SH="$SH_DIR/include.sh"
FIREWALL_INCLUDE_SH="$SH_DIR/firewall_include.sh"
DEBUG_SH="$SH_DIR/debug.sh"

## firewall
FIREWALL_DIR="$HOME_DIR/firewall"
GEOIP_CN_NFT="$FIREWALL_DIR/geoip_cn.nft"
GEOIP6_CN_NFT="$FIREWALL_DIR/geoip6_cn.nft"

## log
LOG_DIR="/var/log/momo"
APP_LOG_PATH="$LOG_DIR/app.log"
CORE_LOG_PATH="$LOG_DIR/core.log"
DEBUG_LOG_PATH="$LOG_DIR/debug.log"

## temp
TEMP_DIR="/var/run/momo"
PID_FILE_PATH="$TEMP_DIR/momo.pid"
STARTED_FLAG_PATH="$TEMP_DIR/started.flag"
HIJACKED_FLAG_PATH="$TEMP_DIR/hijacked.flag"
BRIDGE_NF_CALL_IPTABLES_FLAG_PATH="$TEMP_DIR/bridge_nf_call_iptables.flag"
BRIDGE_NF_CALL_IP6TABLES_FLAG_PATH="$TEMP_DIR/bridge_nf_call_ip6tables.flag"

# functions
get_paths() {
	json_init

	json_add_string home_dir "$HOME_DIR"
	json_add_string profiles_dir "$PROFILES_DIR"
	json_add_string subscriptions_dir "$SUBSCRIPTIONS_DIR"

	json_add_string run_dir "$RUN_DIR"
	json_add_string run_profile_path "$RUN_PROFILE_PATH"

	json_add_string ucode_dir "$UCODE_DIR"
	json_add_string include_uc "$INCLUDE_UC"
	json_add_string hijack_ut "$HIJACK_UT"

	json_add_string sh_dir "$SH_DIR"
	json_add_string include_sh "$INCLUDE_SH"
	json_add_string firewall_include_sh "$FIREWALL_INCLUDE_SH"
	json_add_string debug_sh "$DEBUG_SH"

	json_add_string firewall_dir "$FIREWALL_DIR"
	json_add_string geoip_cn_nft "$GEOIP_CN_NFT"
	json_add_string geoip6_cn_nft "$GEOIP6_CN_NFT"

	json_add_string log_dir "$LOG_DIR"
	json_add_string app_log_path "$APP_LOG_PATH"
	json_add_string core_log_path "$CORE_LOG_PATH"
	json_add_string debug_log_path "$DEBUG_LOG_PATH"

	json_add_string temp_dir "$TEMP_DIR"
	json_add_string pid_file_path "$PID_FILE_PATH"
	json_add_string started_flag_path "$STARTED_FLAG_PATH"
	json_add_string hijacked_flag_path "$HIJACKED_FLAG_PATH"
	json_add_string bridge_nf_call_iptables_flag_path "$BRIDGE_NF_CALL_IPTABLES_FLAG_PATH"
	json_add_string bridge_nf_call_ip6tables_flag_path "$BRIDGE_NF_CALL_IP6TABLES_FLAG_PATH"

	json_dump

	json_cleanup
}

format_filesize() {
	local size="$1"
	[ -z "$size" ] && return
	local kb=1024
	local mb=$((kb * 1024))
	local gb=$((mb * 1024))
	local tb=$((gb * 1024))
	local pb=$((tb * 1024))
	if [ "$size" -lt "$kb" ]; then
		echo "${size} B"
	elif [ "$size" -lt "$mb" ]; then
		awk -v s="$size" -v u="$kb" 'BEGIN { printf "%.2f KB\n", s / u }'
	elif [ "$size" -lt "$gb" ]; then
		awk -v s="$size" -v u="$mb" 'BEGIN { printf "%.2f MB\n", s / u }'
	elif [ "$size" -lt "$tb" ]; then
		awk -v s="$size" -v u="$gb" 'BEGIN { printf "%.2f GB\n", s / u }'
	elif [ "$size" -lt "$pb" ]; then
		awk -v s="$size" -v u="$tb" 'BEGIN { printf "%.2f TB\n", s / u }'
	else
		awk -v s="$size" -v u="$pb" 'BEGIN { printf "%.2f PB\n", s / u }'
	fi
}

prepare_files() {
	if [ ! -d "$LOG_DIR" ]; then
		mkdir -p "$LOG_DIR"
	fi
	if [ ! -f "$APP_LOG_PATH" ]; then
		touch "$APP_LOG_PATH"
	fi
	if [ ! -f "$CORE_LOG_PATH" ]; then
		touch "$CORE_LOG_PATH"
	fi
	if [ ! -d "$TEMP_DIR" ]; then
		mkdir -p "$TEMP_DIR"
	fi
}

log() {
	echo "[$(date "+%Y-%m-%d %H:%M:%S")] [$1] $2" >> "$APP_LOG_PATH"
}

# TUN online check that does not depend on ip-full/jsonfilter: a busybox
# upgrade can clobber /sbin/ip with the applet (no -j) while the apk db
# still lists ip-full as installed, which made the old
# `ip -j link show | jsonfilter` check fail forever and killed a healthy
# core after tun_timeout (2026-12-14). /sys flags need no external tool
# beyond cat; plain `ip link show` (busybox can do it) is the fallback
# for the unlikely case sysfs has no entry for the device.
tun_device_online() {
	local dev="$1" flags
	case "$dev" in ''|*/*) return 1 ;; esac
	if [ -r "/sys/class/net/$dev/flags" ]; then
		flags=$(cat "/sys/class/net/$dev/flags" 2>/dev/null)
		case "$flags" in
			# IFF_UP is bit 0; same semantics as the old flags=[UP] check
			0x*) [ $((flags & 1)) -eq 1 ] ;;
			*) return 1 ;;
		esac
		return
	fi
	ip link show dev "$dev" 2>/dev/null | grep -q '[<,]UP[,>]'
}

# print the TUN interface_name from the profile, by inbound tag
get_tun_device() {
	ucode -S -e "
		import { load_profile } from '/etc/momo/ucode/include.uc';
		const p = load_profile();
		for (let i in (p.inbounds ?? [])) {
			if (i.tag == '$1' && i.type == 'tun' && i.interface_name) {
				print(i.interface_name);
				break;
			}
		}
	"
}

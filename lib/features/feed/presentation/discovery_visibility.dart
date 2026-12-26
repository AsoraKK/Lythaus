// ignore_for_file: public_member_api_docs
import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/feed/application/feed_read_session.dart';

/// Only a server-issued, viewer-bound receipt may record a view.
class DiscoveryVisibility extends ConsumerStatefulWidget {
  const DiscoveryVisibility({
    super.key,
    required this.receipt,
    required this.child,
  });
  final String receipt;
  final Widget child;
  @override
  ConsumerState<DiscoveryVisibility> createState() => _VisibilityState();
}

class _VisibilityState extends ConsumerState<DiscoveryVisibility>
    with WidgetsBindingObserver {
  Timer? _timer;
  ScrollPosition? _position;
  ScrollPosition? _page;
  bool _sent = false;
  bool _active = true;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    _schedule();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _position?.removeListener(_schedule);
    _position = Scrollable.maybeOf(context)?.position;
    _position?.addListener(_schedule);
    _page?.removeListener(_schedule);
    _page = Scrollable.maybeOf(context, axis: Axis.horizontal)?.position;
    _page?.addListener(_schedule);
    _schedule();
  }

  void _schedule() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _sent) return;
      if (!_visible()) {
        _timer?.cancel();
        _timer = null;
        return;
      }
      _timer ??= Timer(const Duration(seconds: 1), _submit);
    });
  }

  bool _visible() {
    if (!_active ||
        !TickerMode.valuesOf(context).enabled ||
        ModalRoute.of(context)?.isCurrent != true) {
      return false;
    }
    final box = context.findRenderObject();
    final viewport = Scrollable.maybeOf(context)?.context.findRenderObject();
    if (box is! RenderBox ||
        viewport is! RenderBox ||
        !box.hasSize ||
        !viewport.hasSize) {
      return false;
    }
    final visible = box.localToGlobal(Offset.zero) & box.size;
    final bounds = (viewport.localToGlobal(Offset.zero) & viewport.size)
        .intersect(Offset.zero & MediaQuery.sizeOf(context));
    if (!visible.overlaps(bounds)) return false;
    final area = visible.intersect(bounds);
    return area.width * area.height >= box.size.width * box.size.height / 2;
  }

  Future<void> _submit() async {
    _timer = null;
    if (!mounted || !_visible() || _sent) return;
    final session = ref.read(feedReadSessionProvider);
    if (!session.isAuthenticated) return;
    _sent = true;
    try {
      final token = await session.readToken();
      if (!mounted || !session.isCurrent || !_visible()) return;
      await ref
          .read(secureDioProvider)
          .post<void>(
            '/api/feed/impressions',
            data: {'receipt': widget.receipt},
            options: Options(headers: {'Authorization': 'Bearer $token'}),
          );
    } catch (_) {
      /* Measurement must never interrupt reading. */
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
  @override
  void dispose() {
    _timer?.cancel();
    _position?.removeListener(_schedule);
    _page?.removeListener(_schedule);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }
}

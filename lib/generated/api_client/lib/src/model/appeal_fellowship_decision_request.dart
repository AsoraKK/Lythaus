//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'appeal_fellowship_decision_request.g.dart';

/// AppealFellowshipDecisionRequest
///
/// Properties:
/// * [statement]
@BuiltValue()
abstract class AppealFellowshipDecisionRequest implements Built<AppealFellowshipDecisionRequest, AppealFellowshipDecisionRequestBuilder> {
  @BuiltValueField(wireName: r'statement')
  String get statement;

  AppealFellowshipDecisionRequest._();

  factory AppealFellowshipDecisionRequest([void updates(AppealFellowshipDecisionRequestBuilder b)]) = _$AppealFellowshipDecisionRequest;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(AppealFellowshipDecisionRequestBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<AppealFellowshipDecisionRequest> get serializer => _$AppealFellowshipDecisionRequestSerializer();
}

class _$AppealFellowshipDecisionRequestSerializer implements PrimitiveSerializer<AppealFellowshipDecisionRequest> {
  @override
  final Iterable<Type> types = const [AppealFellowshipDecisionRequest, _$AppealFellowshipDecisionRequest];

  @override
  final String wireName = r'AppealFellowshipDecisionRequest';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    AppealFellowshipDecisionRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'statement';
    yield serializers.serialize(
      object.statement,
      specifiedType: const FullType(String),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    AppealFellowshipDecisionRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required AppealFellowshipDecisionRequestBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'statement':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.statement = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  AppealFellowshipDecisionRequest deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = AppealFellowshipDecisionRequestBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}
